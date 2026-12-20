//! Cache et état partagé Redis optionnel pour le relais MagicPlus.
//!
//! Activé dès que `REDIS_URL` (ou `MAGICPLUS_RELAIS_REDIS_URL`) est défini.
//! Sans Redis (tests locaux, `spawn_local`, ou indisponibilité temporaire), le relais
//! retombe automatiquement sur sa mémoire locale et sur PostgreSQL / S3 (mode fail-open).

use redis::{aio::ConnectionManager, AsyncCommands, Script};
use serde::{de::DeserializeOwned, Serialize};
use std::time::Duration;

const KEY_PREFIX: &str = "mp:";
/// Taille maximale d'un message chiffré S3 mis en cache dans Redis (256 Ko).
pub const MAX_CACHED_MESSAGE_BYTES: usize = 256 * 1024;
/// Taille maximale d'un média de profil non-CDN mis en cache dans Redis (512 Ko).
pub const MAX_CACHED_MEDIA_BYTES: usize = 512 * 1024;

const RATE_LIMIT_LUA: &str = r#"
local count = redis.call('INCR', KEYS[1])
if count == 1 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return count
"#;

const CLAIM_OAUTH_LUA: &str = r#"
local raw = redis.call('GET', KEYS[1])
if not raw then
    return nil
end
local ok, data = pcall(cjson.decode, raw)
if not ok or type(data) ~= 'table' then
    redis.call('DEL', KEYS[1])
    return 'INVALID'
end
if data['state'] ~= 'pending' then
    return 'USED'
end
if data['deviceId'] == 'web' then
    redis.call('DEL', KEYS[1])
    return 'WEB'
end
data['state'] = 'processing'
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 1000 then
    ttl = 600000
end
redis.call('SET', KEYS[1], cjson.encode(data), 'PX', ttl)
return data['deviceId']
"#;

/// Résultat atomique de la consommation d'un `state` OAuth Discord.
#[derive(Debug, PartialEq, Eq)]
pub enum OAuthClaim {
    /// Flux navigateur (`web`), déjà supprimé de Redis.
    Web,
    /// Flux d'appareil passé atomiquement à `processing`.
    Device(String),
    /// Clé absente, expirée ou déjà consommée.
    InvalidOrUsed,
}

#[derive(Clone)]
pub struct Cache {
    conn: ConnectionManager,
}

impl Cache {
    /// Ouvre une connexion multiplexée Redis (avec reconnexion automatique) et vérifie `PING`.
    pub async fn connect(url: &str) -> anyhow::Result<Self> {
        let client = redis::Client::open(url)?;
        let config = redis::aio::ConnectionManagerConfig::new()
            .set_connection_timeout(Duration::from_secs(5))
            .set_response_timeout(Duration::from_secs(3))
            .set_number_of_retries(2);
        let mut conn = ConnectionManager::new_with_config(client, config).await?;
        let pong: String = redis::cmd("PING").query_async(&mut conn).await?;
        if !pong.eq_ignore_ascii_case("PONG") {
            anyhow::bail!("réponse PING Redis inattendue : {pong}");
        }
        Ok(Self { conn })
    }

    fn key(name: &str) -> String {
        format!("{KEY_PREFIX}{name}")
    }

    pub async fn get_string(&self, name: &str) -> Option<String> {
        let mut conn = self.conn.clone();
        match conn.get::<_, Option<String>>(Self::key(name)).await {
            Ok(v) => v,
            Err(err) => {
                tracing::warn!("redis GET {name} : {err}");
                None
            }
        }
    }

    pub async fn set_string(&self, name: &str, value: &str, ttl: Duration) {
        let secs = ttl.as_secs().max(1);
        let mut conn = self.conn.clone();
        if let Err(err) = conn.set_ex::<_, _, ()>(Self::key(name), value, secs).await {
            tracing::warn!("redis SETEX {name} : {err}");
        }
    }

    pub async fn getdel_string(&self, name: &str) -> Option<Option<String>> {
        let mut conn = self.conn.clone();
        match redis::cmd("GETDEL")
            .arg(Self::key(name))
            .query_async::<Option<String>>(&mut conn)
            .await
        {
            Ok(v) => Some(v),
            Err(err) => {
                tracing::warn!("redis GETDEL {name} : {err}");
                None
            }
        }
    }

    pub async fn get_bytes(&self, name: &str) -> Option<Vec<u8>> {
        let mut conn = self.conn.clone();
        match conn.get::<_, Option<Vec<u8>>>(Self::key(name)).await {
            Ok(v) => v,
            Err(err) => {
                tracing::warn!("redis GET bytes {name} : {err}");
                None
            }
        }
    }

    pub async fn set_bytes(&self, name: &str, value: &[u8], ttl: Duration) {
        let secs = ttl.as_secs().max(1);
        let mut conn = self.conn.clone();
        if let Err(err) = conn.set_ex::<_, _, ()>(Self::key(name), value, secs).await {
            tracing::warn!("redis SETEX bytes {name} : {err}");
        }
    }

    pub async fn get_json<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        let raw = self.get_string(name).await?;
        serde_json::from_str(&raw).ok()
    }

    pub async fn set_json<T: Serialize>(&self, name: &str, value: &T, ttl: Duration) {
        if let Ok(raw) = serde_json::to_string(value) {
            self.set_string(name, &raw, ttl).await;
        }
    }

    pub async fn del(&self, name: &str) {
        let mut conn = self.conn.clone();
        if let Err(err) = conn.del::<_, ()>(Self::key(name)).await {
            tracing::warn!("redis DEL {name} : {err}");
        }
    }

    pub async fn del_many(&self, names: &[String]) {
        if names.is_empty() {
            return;
        }
        let keys: Vec<String> = names.iter().map(|n| Self::key(n)).collect();
        let mut conn = self.conn.clone();
        if let Err(err) = conn.del::<_, ()>(keys).await {
            tracing::warn!("redis DEL batch : {err}");
        }
    }

    /// Incrémente atomiquement un compteur sur une fenêtre fixe.
    /// Retourne `None` en cas d'erreur Redis (pour repli sur la mémoire locale).
    pub async fn incr_window(&self, name: &str, window: Duration) -> Option<u64> {
        let ms = window.as_millis().max(1000) as i64;
        let mut conn = self.conn.clone();
        let script = Script::new(RATE_LIMIT_LUA);
        match script.key(Self::key(name)).arg(ms).invoke_async::<i64>(&mut conn).await {
            Ok(count) => Some(count.max(0) as u64),
            Err(err) => {
                tracing::warn!("redis rate_limit {name} : {err}");
                None
            }
        }
    }

    /// Lit le compteur actuel sans l'incrémenter (`None` en cas d'erreur Redis).
    pub async fn get_counter(&self, name: &str) -> Option<u64> {
        let mut conn = self.conn.clone();
        match conn.get::<_, Option<u64>>(Self::key(name)).await {
            Ok(v) => Some(v.unwrap_or(0)),
            Err(err) => {
                tracing::warn!("redis GET counter {name} : {err}");
                None
            }
        }
    }

    /// Vérifie un rate limit dans Redis (`Some(true)` = autorisé, `Some(false)` = refusé).
    pub async fn rate_limit(&self, scope_key: &str, max: usize, window: Duration) -> Option<bool> {
        let count = self.incr_window(&format!("rl:{scope_key}"), window).await?;
        Some(count <= max as u64)
    }

    /// Consomme atomiquement un `state` OAuth Discord stocké sous `oauth:{token}`.
    /// Retourne `None` si Redis est injoignable (le caller retombe alors sur la map mémoire).
    pub async fn claim_oauth_flow(&self, token: &str) -> Option<OAuthClaim> {
        let mut conn = self.conn.clone();
        let script = Script::new(CLAIM_OAUTH_LUA);
        match script
            .key(Self::key(&format!("oauth:{token}")))
            .invoke_async::<Option<String>>(&mut conn)
            .await
        {
            Ok(None) => Some(OAuthClaim::InvalidOrUsed),
            Ok(Some(v)) if v == "INVALID" || v == "USED" => Some(OAuthClaim::InvalidOrUsed),
            Ok(Some(v)) if v == "WEB" => Some(OAuthClaim::Web),
            Ok(Some(dev)) => Some(OAuthClaim::Device(dev)),
            Err(err) => {
                tracing::warn!("redis claim_oauth_flow : {err}");
                None
            }
        }
    }
}

/// Masque les identifiants d'une URL Redis pour les logs.
pub fn redact_url(url: &str) -> String {
    if let Some(at) = url.rfind('@') {
        if let Some(scheme) = url.find("://") {
            return format!("{}://***@{}", &url[..scheme], &url[at + 1..]);
        }
    }
    url.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_redis_password_for_logs() {
        assert_eq!(
            redact_url("redis://:supersecret@magicplus-redis:6379/0"),
            "redis://***@magicplus-redis:6379/0"
        );
        assert_eq!(
            redact_url("redis://magicplus-redis:6379/0"),
            "redis://magicplus-redis:6379/0"
        );
    }

    #[test]
    fn prefixes_keys_consistently() {
        assert_eq!(Cache::key("profile:123"), "mp:profile:123");
    }
}

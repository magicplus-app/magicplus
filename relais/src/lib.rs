//! Relais MagicPlus : serveur de messages et médias chiffrés de bout en bout.
//!
//! - **Appareils** : identifiés par leur clé publique X25519 (celle de MagicPlus). Pour ouvrir une
//!   session, un appareil chiffre un défi avec sa clé secrète pour la clé publique du relais
//!   (`crypto_box`). Le premier usage d'un identifiant le lie à sa clé.
//! - **Messages** : paquets opaques chiffrés de bout en bout. Par défaut, conservés **sans limite
//!   de durée** jusqu'à suppression manuelle (`MESSAGE_DAYS = 0`). Les accusés de réception les
//!   sortent de la boîte d'arrivée (`acked = 1`) sans les supprimer.
//! - **Médias** : fichiers chiffrés envoyés par parties de 8 Mo. Stockés sur **S3 (Garage)** si
//!   configuré (sinon disque local), conservés **sans limite de durée** jusqu'à suppression
//!   manuelle (`BLOB_DAYS = 0`).

pub mod accounts;
pub mod cache;
pub mod db;
pub mod discord;
pub mod profile;
pub mod s3;
pub mod snowflake;
pub mod social;

use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use crypto_box::{
    aead::{Aead, OsRng},
    Nonce, PublicKey, SalsaBox, SecretKey,
};
use cache::{Cache, MAX_CACHED_MESSAGE_BYTES};
use db::{Db, DbVal, StoreMsgError, TxStmt};
use discord::{DiscordConfig, DiscordFlow};
use rand::RngCore;
use s3::{S3Client, S3Config};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::{Path as FsPath, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{io::AsyncWriteExt, sync::Notify};
use tower_http::cors::{AllowOrigin, CorsLayer};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Paquet de message (déjà chiffré) : comme une trame de l'app.
pub const MAX_MESSAGE_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_BATCH: usize = 200;
/// En attente pour un appareil (`0` = illimité).
pub const MAX_PENDING_BYTES: i64 = 0;
pub const MAX_PENDING_MESSAGES: i64 = 0;
pub const PART_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_BLOB_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// Espace des médias d'un appareil (`0` = illimité).
pub const MAX_STORAGE_BYTES: i64 = 0;
pub const MAX_READERS: usize = 256;
/// Durée de conservation (`0` = indéterminée, jusqu'à suppression manuelle).
pub const MESSAGE_DAYS: i64 = 0;
pub const BLOB_DAYS: i64 = 0;
const SESSION: Duration = Duration::from_secs(24 * 3600);
const CHALLENGE: Duration = Duration::from_secs(120);
const LONG_POLL_MAX: u64 = 25;

#[derive(Debug, Clone)]
pub struct RelayConfig {
    pub message_days: i64,
    pub blob_days: i64,
    pub max_storage_bytes: i64,
    pub max_pending_bytes: i64,
    pub max_pending_messages: i64,
    pub database_url: Option<String>,
    pub db_max_connections: u32,
    pub redis_url: Option<String>,
    pub s3: Option<S3Config>,
    pub assets_s3: Option<S3Config>,
    pub assets_public_url: Option<String>,
    pub discord: Option<DiscordConfig>,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            message_days: MESSAGE_DAYS,
            blob_days: BLOB_DAYS,
            max_storage_bytes: MAX_STORAGE_BYTES,
            max_pending_bytes: MAX_PENDING_BYTES,
            max_pending_messages: MAX_PENDING_MESSAGES,
            database_url: None,
            db_max_connections: 16,
            redis_url: None,
            s3: None,
            assets_s3: None,
            assets_public_url: None,
            discord: None,
        }
    }
}

impl RelayConfig {
    pub fn from_env() -> Self {
        fn env_i64(key: &str, default: i64) -> i64 {
            std::env::var(key).ok().and_then(|v| v.trim().parse::<i64>().ok()).filter(|&v| v >= 0).unwrap_or(default)
        }
        let database_url = std::env::var("DATABASE_URL")
            .ok()
            .or_else(|| std::env::var("MAGICPLUS_RELAIS_DATABASE_URL").ok())
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let redis_url = std::env::var("REDIS_URL")
            .ok()
            .or_else(|| std::env::var("MAGICPLUS_RELAIS_REDIS_URL").ok())
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let db_max_connections = std::env::var("MAGICPLUS_RELAIS_DB_MAX_CONNS")
            .ok()
            .and_then(|v| v.trim().parse::<u32>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(16);
        let (assets_s3, assets_public_url) = match S3Config::assets_from_env() {
            Some((cfg, url)) => (Some(cfg), Some(url)),
            None => (None, None),
        };
        Self {
            message_days: env_i64("MAGICPLUS_RELAIS_MESSAGE_DAYS", MESSAGE_DAYS),
            blob_days: env_i64("MAGICPLUS_RELAIS_BLOB_DAYS", BLOB_DAYS),
            max_storage_bytes: env_i64("MAGICPLUS_RELAIS_MAX_STORAGE_BYTES", MAX_STORAGE_BYTES),
            max_pending_bytes: env_i64("MAGICPLUS_RELAIS_MAX_PENDING_BYTES", MAX_PENDING_BYTES),
            max_pending_messages: env_i64("MAGICPLUS_RELAIS_MAX_PENDING_MESSAGES", MAX_PENDING_MESSAGES),
            database_url,
            db_max_connections,
            redis_url,
            s3: S3Config::from_env(),
            assets_s3,
            assets_public_url,
            discord: DiscordConfig::from_env(),
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn random_hex(bytes: usize) -> String {
    let mut buffer = vec![0_u8; bytes];
    OsRng.fill_bytes(&mut buffer);
    buffer.iter().map(|b| format!("{b:02x}")).collect()
}

fn valid_device_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn valid_blob_id(id: &str) -> bool {
    id.len() == 32 && id.chars().all(|c| c.is_ascii_hexdigit())
}

fn decode_key(value: &str) -> Option<PublicKey> {
    let bytes: [u8; 32] = B64.decode(value.trim()).ok()?.try_into().ok()?;
    Some(PublicKey::from(bytes))
}

// ------------------------------------------------------------------ erreurs

#[derive(Debug)]
pub struct ApiError(StatusCode, String);

impl ApiError {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(status, message.into())
    }
    fn bad(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, message)
    }
    fn internal(error: impl std::fmt::Display) -> Self {
        tracing::error!("erreur interne : {error}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "erreur interne")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({ "error": self.1 }))).into_response()
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(error: anyhow::Error) -> Self {
        tracing::error!("base de données : {error}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "erreur interne")
    }
}

impl From<std::io::Error> for ApiError {
    fn from(error: std::io::Error) -> Self {
        tracing::error!("fichier : {error}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "erreur interne")
    }
}

type ApiResult<T> = Result<T, ApiError>;

// ------------------------------------------------------------------ état

pub struct Relay {
    db: Db,
    blobs: PathBuf,
    secret: SecretKey,
    config: RelayConfig,
    cache: Option<Cache>,
    s3: Option<S3Client>,
    assets_s3: Option<S3Client>,
    assets_public_url: Option<String>,
    /// Défis en cours (en base64) → appareil et échéance.
    challenges: Mutex<HashMap<String, (String, Instant)>>,
    sessions: Mutex<HashMap<String, (String, Instant)>>,
    /// Réveil des relevés en attente, par appareil.
    waiters: Mutex<HashMap<String, Arc<Notify>>>,
    /// Réveil des relevés sociaux (amis, demandes, profils) en attente, par `discord_id`.
    social_waiters: Mutex<HashMap<String, Arc<Notify>>>,
    /// Révisions sociales locales par `discord_id` (repli sans Redis).
    social_revs: Mutex<HashMap<String, u64>>,
    /// Séquence monotone de révision sociale initialisée à l'horodatage courant.
    social_seq: AtomicU64,
    /// Essais de connexion ratés récents, par compte (et par appareil sur ce compte).
    failures: Mutex<HashMap<String, Vec<Instant>>>,
    /// Limitation de débit globale (fenêtre glissante, par clé endpoint/IP ou appareil).
    rate_limits: Mutex<HashMap<String, Vec<Instant>>>,
    /// Fichiers dont un morceau est en cours d'écriture (un seul à la fois par fichier).
    uploading: Mutex<HashSet<String>>,
    discord_flows: Mutex<HashMap<String, DiscordFlow>>,
}

struct UploadGuard<'a> {
    relay: &'a Relay,
    id: String,
}

impl Drop for UploadGuard<'_> {
    fn drop(&mut self) {
        self.relay.uploading.lock().unwrap_or_else(|p| p.into_inner()).remove(&self.id);
    }
}

fn load_or_create_secret(dir: &FsPath) -> anyhow::Result<SecretKey> {
    std::fs::create_dir_all(dir.join("blobs"))?;
    let key_path = dir.join("cle-relais");
    let secret = match std::fs::read(&key_path) {
        Ok(bytes) => SecretKey::from(<[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| anyhow::anyhow!("clé du relais abîmée"))?),
        Err(_) => {
            let secret = SecretKey::generate(&mut OsRng);
            std::fs::write(&key_path, secret.to_bytes())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&key_path, std::fs::Permissions::from_mode(0o600))?;
            }
            secret
        }
    };
    Ok(secret)
}

impl Relay {
    /// Ouvre (ou crée) le relais dans `dir` avec la configuration par défaut (SQLite local).
    pub fn open(dir: &FsPath) -> anyhow::Result<Arc<Self>> {
        Self::open_with_config(dir, RelayConfig::default())
    }

    /// Ouvre (ou crée) le relais en mode synchrone (SQLite local uniquement ; tests et `spawn_local`).
    pub fn open_with_config(dir: &FsPath, config: RelayConfig) -> anyhow::Result<Arc<Self>> {
        if config.database_url.is_some() {
            anyhow::bail!("DATABASE_URL est défini : utilisez Relay::open_with_config_async pour PostgreSQL");
        }
        let secret = load_or_create_secret(dir)?;
        let s3 = match config.s3.clone() {
            Some(s3_cfg) => Some(S3Client::new(s3_cfg)?),
            None => None,
        };
        let assets_s3 = match config.assets_s3.clone() {
            Some(s3_cfg) => Some(S3Client::new(s3_cfg)?),
            None => None,
        };
        let assets_public_url = config.assets_public_url.clone().filter(|s| !s.is_empty());
        let db = Db::open_sqlite(&dir.join("relais.db"))?;
        Ok(Arc::new(Self {
            db,
            blobs: dir.join("blobs"),
            secret,
            config,
            cache: None,
            s3,
            assets_s3,
            assets_public_url,
            challenges: Mutex::default(),
            sessions: Mutex::default(),
            waiters: Mutex::default(),
            social_waiters: Mutex::default(),
            social_revs: Mutex::default(),
            social_seq: AtomicU64::new((now_ms().max(1)) as u64),
            failures: Mutex::default(),
            rate_limits: Mutex::default(),
            uploading: Mutex::default(),
            discord_flows: Mutex::default(),
        }))
    }

    /// Ouvre (ou crée) le relais en mode asynchrone (PostgreSQL si `config.database_url` est défini,
    /// sinon fallback SQLite local ; Redis si `config.redis_url` est défini, sinon fallback mémoire).
    pub async fn open_with_config_async(dir: &FsPath, config: RelayConfig) -> anyhow::Result<Arc<Self>> {
        let secret = load_or_create_secret(dir)?;
        let s3 = match config.s3.clone() {
            Some(s3_cfg) => Some(S3Client::new(s3_cfg)?),
            None => None,
        };
        let assets_s3 = match config.assets_s3.clone() {
            Some(s3_cfg) => Some(S3Client::new(s3_cfg)?),
            None => None,
        };
        let assets_public_url = config.assets_public_url.clone().filter(|s| !s.is_empty());
        let cache = match config.redis_url.as_deref() {
            Some(url) => {
                let safe_url = cache::redact_url(url);
                let mut connected = None;
                for attempt in 1..=3 {
                    match Cache::connect(url).await {
                        Ok(c) => {
                            tracing::info!("cache Redis connecté ({safe_url})");
                            connected = Some(c);
                            break;
                        }
                        Err(err) => {
                            tracing::warn!("connexion Redis ({safe_url}) tentative {attempt}/3 échouée : {err}");
                            if attempt < 3 {
                                tokio::time::sleep(Duration::from_secs(1)).await;
                            }
                        }
                    }
                }
                if connected.is_none() {
                    tracing::warn!("Redis indisponible ({safe_url}), démarrage avec cache mémoire local");
                }
                connected
            }
            None => None,
        };
        let db = match config.database_url.as_deref() {
            Some(url) => Db::connect_postgres(url, config.db_max_connections).await?,
            None => Db::open_sqlite(&dir.join("relais.db"))?,
        };
        db.backfill_snowflakes().await?;
        let relay = Arc::new(Self {
            db,
            blobs: dir.join("blobs"),
            secret,
            config,
            cache,
            s3,
            assets_s3,
            assets_public_url,
            challenges: Mutex::default(),
            sessions: Mutex::default(),
            waiters: Mutex::default(),
            social_waiters: Mutex::default(),
            social_revs: Mutex::default(),
            social_seq: AtomicU64::new((now_ms().max(1)) as u64),
            failures: Mutex::default(),
            rate_limits: Mutex::default(),
            uploading: Mutex::default(),
            discord_flows: Mutex::default(),
        });
        let backfill_relay = Arc::clone(&relay);
        tokio::spawn(async move {
            discord::backfill_discord_avatars(backfill_relay).await;
        });
        Ok(relay)
    }

    pub fn assets_cdn_url(&self) -> Option<&str> {
        self.assets_public_url.as_deref().filter(|_| self.assets_s3.is_some())
    }

    pub fn public_key(&self) -> PublicKey {
        self.secret.public_key()
    }

    pub fn database_kind(&self) -> &'static str {
        self.db.kind()
    }

    pub fn cache_kind(&self) -> &'static str {
        if self.cache.is_some() {
            "redis"
        } else {
            "memory"
        }
    }

    pub fn storage_kind(&self) -> &'static str {
        if self.s3.is_some() {
            "s3"
        } else {
            "local"
        }
    }

    pub fn s3_bucket(&self) -> Option<&str> {
        self.s3.as_ref().map(|s| s.bucket())
    }

    fn waiter(&self, device: &str) -> Arc<Notify> {
        self.waiters.lock().unwrap_or_else(|p| p.into_inner()).entry(device.to_string()).or_default().clone()
    }

    pub(crate) fn social_waiter(&self, user_id: &str) -> Arc<Notify> {
        let mut waiters = self.social_waiters.lock().unwrap_or_else(|p| p.into_inner());
        if waiters.len() > 50_000 {
            waiters.retain(|_, n| Arc::strong_count(n) > 1);
        }
        waiters.entry(user_id.to_string()).or_default().clone()
    }

    pub(crate) async fn social_rev(&self, user_id: &str) -> u64 {
        if let Some(cache) = &self.cache {
            if let Some(rev) = cache.get_counter(&format!("srev:{user_id}")).await {
                return rev;
            }
        }
        self.social_revs
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(user_id)
            .copied()
            .unwrap_or(0)
    }

    pub(crate) async fn notify_social(&self, user_id: &str) {
        let next = self.social_seq.fetch_add(1, Ordering::Relaxed) + 1;
        {
            let mut revs = self.social_revs.lock().unwrap_or_else(|p| p.into_inner());
            if revs.len() > 100_000 {
                revs.clear();
            }
            revs.insert(user_id.to_string(), next);
        }
        if let Some(cache) = &self.cache {
            let _ = cache
                .incr_window(&format!("srev:{user_id}"), Duration::from_secs(30 * 86_400))
                .await;
        }
        self.social_waiter(user_id).notify_waiters();
    }

    pub(crate) async fn notify_social_pair(&self, a: &str, b: &str) {
        self.notify_social(a).await;
        if b != a {
            self.notify_social(b).await;
        }
    }

    pub(crate) fn check_rate_limit(&self, key: &str, max: usize, window: Duration) -> ApiResult<()> {
        let now = Instant::now();
        let mut limits = self.rate_limits.lock().unwrap_or_else(|p| p.into_inner());
        if limits.len() > 100_000 {
            limits.retain(|_, list| {
                list.retain(|at| now.saturating_duration_since(*at) < window);
                !list.is_empty()
            });
            if limits.len() > 100_000 && !limits.contains_key(key) {
                return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "trop de requêtes, réessayez plus tard"));
            }
        }
        let list = limits.entry(key.to_string()).or_default();
        list.retain(|at| now.saturating_duration_since(*at) < window);
        if list.len() >= max {
            return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "trop de requêtes, réessayez dans un instant"));
        }
        list.push(now);
        Ok(())
    }

    pub(crate) async fn check_rate_limit_async(&self, key: &str, max: usize, window: Duration) -> ApiResult<()> {
        if let Some(cache) = &self.cache {
            if let Some(allowed) = cache.rate_limit(key, max, window).await {
                return if allowed {
                    Ok(())
                } else {
                    Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "trop de requêtes, réessayez dans un instant"))
                };
            }
        }
        self.check_rate_limit(key, max, window)
    }

    fn bearer_token(headers: &HeaderMap) -> ApiResult<&str> {
        headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "session manquante"))
    }

    /// Appareil de la session (`Authorization: Bearer …`).
    #[allow(dead_code)]
    fn device(&self, headers: &HeaderMap) -> ApiResult<String> {
        let token = Self::bearer_token(headers)?;
        let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        match sessions.get(token) {
            Some((device, expires)) if *expires > Instant::now() => Ok(device.clone()),
            _ => Err(ApiError::new(StatusCode::UNAUTHORIZED, "session expirée")),
        }
    }

    /// Appareil de la session (`Authorization: Bearer …`) via Redis si actif, sinon mémoire locale.
    pub(crate) async fn device_async(&self, headers: &HeaderMap) -> ApiResult<String> {
        let token = Self::bearer_token(headers)?;
        if let Some(cache) = &self.cache {
            if let Some(device) = cache.get_string(&format!("sess:{token}")).await {
                return Ok(device);
            }
        }
        let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        match sessions.get(token) {
            Some((device, expires)) if *expires > Instant::now() => Ok(device.clone()),
            _ => Err(ApiError::new(StatusCode::UNAUTHORIZED, "session expirée")),
        }
    }

    /// Ménage : respecte la rétention configurée (`0` = conservation indéterminée jusqu'à
    /// suppression manuelle). Nettoie toujours les téléversements incomplets abandonnés (> 24 h)
    /// ainsi que les défis et sessions expirés.
    pub async fn cleanup(&self) -> anyhow::Result<()> {
        let now = now_ms();
        let mut msg_s3_keys = Vec::new();
        let mut blob_cleanup: Vec<(String, Option<String>, Option<String>)> = Vec::new();
        if self.config.message_days > 0 {
            let cutoff = now - self.config.message_days * 86_400_000;
            let rows = self
                .db
                .query_all("SELECT id, s3_key FROM messages WHERE sent_ms < ?1", &[DbVal::from(cutoff)])
                .await?;
            for r in rows {
                let id = r.int(0);
                let key = r.opt_text(1);
                self.db.execute("DELETE FROM messages WHERE id = ?1", &[DbVal::from(id)]).await?;
                if let Some(k) = key {
                    msg_s3_keys.push(k);
                }
            }
        }
        let incomplete_cutoff = now - 86_400_000;
        let rows = if self.config.blob_days > 0 {
            let blob_cutoff = now - self.config.blob_days * 86_400_000;
            self.db
                .query_all(
                    "SELECT id, s3_key, s3_upload_id FROM blobs WHERE created < ?1 OR (complete = 0 AND created < ?2)",
                    &[DbVal::from(blob_cutoff), DbVal::from(incomplete_cutoff)],
                )
                .await?
        } else {
            self.db
                .query_all(
                    "SELECT id, s3_key, s3_upload_id FROM blobs WHERE complete = 0 AND created < ?1",
                    &[DbVal::from(incomplete_cutoff)],
                )
                .await?
        };
        for r in rows {
            let id = r.text(0);
            let key = r.opt_text(1);
            let upload_id = r.opt_text(2);
            self.db.execute("DELETE FROM blobs WHERE id = ?1", &[DbVal::from(id.as_str())]).await?;
            blob_cleanup.push((id, key, upload_id));
        }
        if let Some(s3) = &self.s3 {
            let cache_keys: Vec<String> = msg_s3_keys.iter().map(|k| format!("s3_msg:{k}")).collect();
            if let Some(cache) = &self.cache {
                cache.del_many(&cache_keys).await;
            }
            for key in msg_s3_keys {
                if let Err(error) = s3.delete_object(&key).await {
                    tracing::warn!("suppression S3 message {key} : {error}");
                }
            }
        }
        for (id, key, upload_id) in blob_cleanup {
            if let (Some(s3), Some(k)) = (&self.s3, &key) {
                if let Some(uid) = &upload_id {
                    let _ = s3.abort_multipart_upload(k, uid).await;
                } else {
                    let _ = s3.delete_object(k).await;
                }
            }
            let _ = std::fs::remove_file(self.blobs.join(&id));
        }
        let instant = Instant::now();
        self.challenges.lock().unwrap_or_else(|p| p.into_inner()).retain(|_, (_, at)| *at > instant);
        self.sessions.lock().unwrap_or_else(|p| p.into_inner()).retain(|_, (_, at)| *at > instant);
        self.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).retain(|_, f| f.expires > instant);
        self.rate_limits.lock().unwrap_or_else(|p| p.into_inner()).retain(|_, list| {
            list.retain(|at| instant.saturating_duration_since(*at) < Duration::from_secs(15 * 60));
            !list.is_empty()
        });
        Ok(())
    }
}

// ------------------------------------------------------------------ routes

pub(crate) fn request_ip(headers: &HeaderMap) -> String {
    if let Some(ip) = headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok()).map(str::trim) {
        if !ip.is_empty() && ip.len() <= 64 {
            return ip.to_string();
        }
    }
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xff.split(',').next().map(str::trim) {
            if !first.is_empty() && first.len() <= 64 {
                return first.to_string();
            }
        }
    }
    String::new()
}

fn rate_limit_ip_key(scope: &str, headers: &HeaderMap) -> String {
    let ip = request_ip(headers);
    if ip.is_empty() {
        format!("{scope}:local")
    } else {
        format!("{scope}:{ip}")
    }
}

async fn security_headers(req: Request, next: Next) -> Response {
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.entry(header::X_CONTENT_TYPE_OPTIONS).or_insert(HeaderValue::from_static("nosniff"));
    headers.entry(header::X_FRAME_OPTIONS).or_insert(HeaderValue::from_static("DENY"));
    headers.entry(header::REFERRER_POLICY).or_insert(HeaderValue::from_static("no-referrer"));
    resp
}

fn origin_allowed(origin: &str, extra: &[String], allow_localhost: bool) -> bool {
    if extra.iter().any(|item| item == "*" || item.eq_ignore_ascii_case(origin)) {
        return true;
    }
    let o = origin.trim_end_matches('/');
    if matches!(
        o,
        "https://magicplus-service.iptron.xyz"
            | "https://magicplus.iptron.xyz"
            | "http://tauri.localhost"
            | "https://tauri.localhost"
            | "tauri://localhost"
    ) {
        return true;
    }
    if !allow_localhost {
        return false;
    }
    for prefix in ["http://127.0.0.1:", "http://localhost:", "https://127.0.0.1:", "https://localhost:"] {
        if let Some(port) = o.strip_prefix(prefix) {
            if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    matches!(o, "http://127.0.0.1" | "http://localhost")
}

fn cors_layer() -> CorsLayer {
    let extra: Vec<String> = std::env::var("MAGICPLUS_RELAIS_CORS_ORIGINS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let allow_localhost = !matches!(
        std::env::var("MAGICPLUS_RELAIS_ALLOW_LOCALHOST_CORS")
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase()
            .as_str(),
        "0" | "false" | "no"
    );
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |value, _| {
            value.to_str().map(|s| origin_allowed(s, &extra, allow_localhost)).unwrap_or(false)
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, header::ACCEPT])
        .max_age(Duration::from_secs(600))
}

pub fn router(relay: Arc<Relay>) -> Router {
    Router::new()
        .route("/", get(discord::home))
        .route("/login", get(discord::home))
        .route("/v1/info", get(info))
        .route("/v1/auth/challenge", post(challenge))
        .route("/v1/auth/session", post(session))
        .route("/v1/auth/discord/login", get(discord::web_login))
        .route("/v1/auth/discord/start", post(discord::start))
        .route("/v1/auth/discord/callback", get(discord::callback))
        .route("/v1/auth/discord/status", get(discord::status))
        .route("/v1/auth/discord/me", get(discord::me))
        .route("/v1/auth/discord/logout", post(discord::logout))
        .route("/v1/profile/me", get(profile::get_me).put(profile::update_me))
        .route(
            "/v1/profile/me/media/{kind}",
            post(profile::upload_media)
                .layer(DefaultBodyLimit::max(profile::MAX_PROFILE_MEDIA_BYTES + 1024))
                .delete(profile::delete_media),
        )
        .route("/v1/profile/media/{id}", get(profile::get_media))
        .route("/v1/users/{discordId}/profile", get(profile::get_user))
        .route("/v1/network/endpoints", post(social::update_endpoints))
        .route("/v1/network/peers", get(social::network_peers))
        .route("/v1/users/search", get(social::search_users))
        .route("/v1/friends", get(social::list_friends))
        .route("/v1/friends/request", post(social::request_friend))
        .route("/v1/friends/answer", post(social::answer_friend))
        .route("/v1/friends/{userId}", delete(social::remove_friend))
        .route("/v1/messages", post(send_messages).get(fetch_messages))
        .route("/v1/messages/ack", post(ack_messages))
        .route("/v1/messages/history", get(fetch_history))
        .route("/v1/messages/delete", post(delete_messages))
        .route("/v1/messages/{id}", delete(delete_message))
        .route("/v1/blobs", post(create_blob))
        .route(
            "/v1/blobs/{id}/parts/{n}",
            put(upload_part).layer(DefaultBodyLimit::max(PART_BYTES + 1024)),
        )
        .route("/v1/blobs/{id}/complete", post(complete_blob))
        .route("/v1/blobs/{id}", get(download_blob).delete(delete_blob))
        .route("/v1/accounts", post(accounts::create))
        .route("/v1/accounts/{name}", get(accounts::lookup))
        .route("/v1/accounts/{name}/salt", get(accounts::salt))
        .route("/v1/accounts/{name}/login", post(accounts::login))
        .route("/v1/accounts/{name}/recover", post(accounts::recover))
        .route("/v1/accounts/{name}/devices", put(accounts::update_devices))
        .route("/v1/accounts/{name}/credentials", put(accounts::update_credentials))
        .layer(DefaultBodyLimit::max(MAX_BATCH.min(8) * MAX_MESSAGE_BYTES * 4 / 3 + 64 * 1024))
        .layer(middleware::from_fn(security_headers))
        .layer(cors_layer())
        .with_state(relay)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    version: &'static str,
    server_key: String,
    max_message_bytes: usize,
    part_bytes: usize,
    max_blob_bytes: u64,
    message_days: i64,
    blob_days: i64,
    database: &'static str,
    cache: &'static str,
    storage: &'static str,
    #[serde(rename = "assetsCdn", skip_serializing_if = "Option::is_none")]
    assets_cdn: Option<String>,
    retention: &'static str,
    #[serde(rename = "discordOAuth")]
    discord_oauth: bool,
}

async fn info(State(relay): State<Arc<Relay>>) -> Json<Info> {
    let retention = if relay.config.message_days == 0 && relay.config.blob_days == 0 {
        "indefinite"
    } else {
        "expiring"
    };
    Json(Info {
        version: VERSION,
        server_key: B64.encode(relay.public_key().as_bytes()),
        max_message_bytes: MAX_MESSAGE_BYTES,
        part_bytes: PART_BYTES,
        max_blob_bytes: MAX_BLOB_BYTES,
        message_days: relay.config.message_days,
        blob_days: relay.config.blob_days,
        database: relay.database_kind(),
        cache: relay.cache_kind(),
        storage: relay.storage_kind(),
        assets_cdn: relay.assets_cdn_url().map(str::to_string),
        retention,
        discord_oauth: relay.config.discord.is_some(),
    })
}

// ---- authentification

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChallengeRequest {
    device_id: String,
}

async fn challenge(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Json(request): Json<ChallengeRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    relay.check_rate_limit_async(&rate_limit_ip_key("challenge", &headers), 60, Duration::from_secs(60)).await?;
    if !valid_device_id(&request.device_id) {
        return Err(ApiError::bad("identifiant d'appareil invalide"));
    }
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let encoded = B64.encode(bytes);
    if let Some(cache) = &relay.cache {
        cache.set_string(&format!("chal:{encoded}"), &request.device_id, CHALLENGE).await;
    }
    let now = Instant::now();
    let mut challenges = relay.challenges.lock().unwrap_or_else(|p| p.into_inner());
    if challenges.len() > 10_000 {
        challenges.retain(|_, (_, until)| *until > now);
    }
    if challenges.len() > 100_000 {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "trop de demandes"));
    }
    challenges.insert(encoded.clone(), (request.device_id, now + CHALLENGE));
    Ok(Json(serde_json::json!({ "challenge": encoded })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionRequest {
    device_id: String,
    public_key: String,
    challenge: String,
    nonce: String,
    proof: String,
}

pub fn proof_plaintext(challenge: &[u8], device_id: &str) -> Vec<u8> {
    let mut plain = b"magicplus-relais/1:".to_vec();
    plain.extend_from_slice(challenge);
    plain.extend_from_slice(device_id.as_bytes());
    plain
}

async fn session(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Json(request): Json<SessionRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    relay.check_rate_limit_async(&rate_limit_ip_key("session", &headers), 60, Duration::from_secs(60)).await?;
    let refused = || ApiError::new(StatusCode::UNAUTHORIZED, "preuve refusée");
    let public = decode_key(&request.public_key).ok_or_else(|| ApiError::bad("clé publique invalide"))?;
    let challenge_ok = if let Some(cache) = &relay.cache {
        match cache.getdel_string(&format!("chal:{}", request.challenge)).await {
            Some(Some(device)) => {
                relay.challenges.lock().unwrap_or_else(|p| p.into_inner()).remove(&request.challenge);
                device == request.device_id
            }
            Some(None) => false,
            None => relay
                .challenges
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(&request.challenge)
                .is_some_and(|(device, until)| device == request.device_id && until > Instant::now()),
        }
    } else {
        relay
            .challenges
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&request.challenge)
            .is_some_and(|(device, until)| device == request.device_id && until > Instant::now())
    };
    if !challenge_ok {
        return Err(refused());
    }
    let expected = B64.decode(&request.challenge).map_err(|_| refused())?;
    let nonce: [u8; 24] = B64.decode(&request.nonce).ok().and_then(|n| n.try_into().ok()).ok_or_else(refused)?;
    let proof = B64.decode(&request.proof).map_err(|_| refused())?;
    let plain = SalsaBox::new(&public, &relay.secret).decrypt(Nonce::from_slice(&nonce), proof.as_slice()).map_err(|_| refused())?;
    if plain != proof_plaintext(&expected, &request.device_id) {
        return Err(refused());
    }
    let pk_cache_key = format!("dev_pk:{}", request.device_id);
    let known = if let Some(cache) = &relay.cache {
        if let Some(cached) = cache.get_string(&pk_cache_key).await {
            Some(cached)
        } else {
            let db_pk = relay
                .db
                .query_opt("SELECT public_key FROM devices WHERE id = ?1", &[DbVal::from(request.device_id.as_str())])
                .await?
                .map(|r| r.text(0));
            if let Some(ref pk) = db_pk {
                cache.set_string(&pk_cache_key, pk, Duration::from_secs(600)).await;
            }
            db_pk
        }
    } else {
        relay
            .db
            .query_opt("SELECT public_key FROM devices WHERE id = ?1", &[DbVal::from(request.device_id.as_str())])
            .await?
            .map(|r| r.text(0))
    };
    let key = B64.encode(public.as_bytes());
    match known {
        Some(stored) if stored != key => {
            return Err(ApiError::new(StatusCode::CONFLICT, "cet identifiant appartient à une autre clé"));
        }
        Some(_) => {
            relay
                .db
                .execute(
                    "UPDATE devices SET last_seen = ?2 WHERE id = ?1",
                    &[DbVal::from(request.device_id.as_str()), DbVal::from(now_ms())],
                )
                .await?;
        }
        None => {
            relay
                .db
                .execute(
                    "INSERT INTO devices (id, public_key, created, last_seen) VALUES (?1, ?2, ?3, ?3)",
                    &[
                        DbVal::from(request.device_id.as_str()),
                        DbVal::from(key.as_str()),
                        DbVal::from(now_ms()),
                    ],
                )
                .await?;
            if let Some(cache) = &relay.cache {
                cache.set_string(&pk_cache_key, &key, Duration::from_secs(600)).await;
            }
        }
    }
    let token = random_hex(32);
    if let Some(cache) = &relay.cache {
        cache.set_string(&format!("sess:{token}"), &request.device_id, SESSION).await;
    }
    let now = Instant::now();
    let mut sessions = relay.sessions.lock().unwrap_or_else(|p| p.into_inner());
    if sessions.len() > 10_000 {
        sessions.retain(|_, (_, expires)| *expires > now);
    }
    if sessions.len() > 100_000 {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "trop de sessions actives"));
    }
    sessions.insert(token.clone(), (request.device_id, now + SESSION));
    Ok(Json(serde_json::json!({ "token": token, "expiresIn": SESSION.as_secs() })))
}

// ---- messages

#[derive(Deserialize)]
struct OutgoingMessage {
    to: String,
    payload: String,
}

#[derive(Deserialize)]
struct SendRequest {
    messages: Vec<OutgoingMessage>,
}

async fn send_messages(State(relay): State<Arc<Relay>>, headers: HeaderMap, Json(request): Json<SendRequest>) -> ApiResult<Json<serde_json::Value>> {
    let sender = relay.device_async(&headers).await?;
    if request.messages.is_empty() || request.messages.len() > MAX_BATCH {
        return Err(ApiError::bad(format!("1 à {MAX_BATCH} messages par envoi")));
    }
    let mut decoded = Vec::with_capacity(request.messages.len());
    for message in &request.messages {
        if !valid_device_id(&message.to) {
            return Err(ApiError::bad("destinataire invalide"));
        }
        let payload = B64.decode(&message.payload).map_err(|_| ApiError::bad("paquet illisible"))?;
        if payload.is_empty() || payload.len() > MAX_MESSAGE_BYTES {
            return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "paquet trop gros"));
        }
        decoded.push((message.to.clone(), payload));
    }
    let now = now_ms();
    // Si S3 est configuré, les paquets chiffrés sont enregistrés dans S3 (Garage) et la base garde
    // seulement les métadonnées + clé S3. Les petits paquets sont pré-chauffés dans Redis pour
    // éviter un GET Garage immédiat à la lecture par le destinataire.
    let mut prepared: Vec<(String, Vec<u8>, i64, Option<String>)> = Vec::with_capacity(decoded.len());
    let mut warm_cache: Vec<(String, Vec<u8>)> = Vec::new();
    if let Some(s3) = &relay.s3 {
        for (to, payload) in decoded {
            let size = payload.len() as i64;
            let s3_key = format!("messages/{to}/{}-{}.bin", now, random_hex(12));
            let cache_copy = (relay.cache.is_some() && payload.len() <= MAX_CACHED_MESSAGE_BYTES)
                .then(|| payload.clone());
            s3.put_object(&s3_key, payload, "application/octet-stream").await.map_err(ApiError::internal)?;
            if let Some(bytes) = cache_copy {
                warm_cache.push((format!("s3_msg:{s3_key}"), bytes));
            }
            prepared.push((to, Vec::new(), size, Some(s3_key)));
        }
    } else {
        for (to, payload) in decoded {
            let size = payload.len() as i64;
            prepared.push((to, payload, size, None));
        }
    }
    let result = relay
        .db
        .store_messages_tx(
            &sender,
            now,
            relay.config.max_pending_messages,
            relay.config.max_pending_bytes,
            &prepared,
        )
        .await;
    let saved = match result {
        Ok(saved) => saved,
        Err(error) => {
            if let Some(s3) = &relay.s3 {
                for (_, _, _, s3_key) in prepared {
                    if let Some(key) = s3_key {
                        let _ = s3.delete_object(&key).await;
                    }
                }
            }
            return Err(match error {
                StoreMsgError::NotFound(to) => ApiError::new(StatusCode::NOT_FOUND, format!("appareil inconnu du relais : {to}")),
                StoreMsgError::Full(to) => ApiError::new(StatusCode::INSUFFICIENT_STORAGE, format!("boîte aux lettres pleine : {to}")),
                StoreMsgError::Db(e) => e.into(),
            });
        }
    };
    if let Some(cache) = &relay.cache {
        for (key, bytes) in warm_cache {
            cache.set_bytes(&key, &bytes, Duration::from_secs(600)).await;
        }
    }
    for (_, recipient) in &saved {
        relay.waiter(recipient).notify_waiters();
    }
    let ids: Vec<i64> = saved.iter().map(|(id, _)| *id).collect();
    Ok(Json(serde_json::json!({ "accepted": saved.len(), "ids": ids })))
}

#[derive(Deserialize)]
struct FetchQuery {
    #[serde(default)]
    after: i64,
    #[serde(default)]
    wait: u64,
}

#[derive(Deserialize)]
struct HistoryQuery {
    #[serde(default)]
    after: i64,
    #[serde(default = "default_history_limit")]
    limit: i64,
}

fn default_history_limit() -> i64 {
    100
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IncomingMessage {
    id: i64,
    from: String,
    from_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<String>,
    sent_ms: i64,
    acked: bool,
    payload: String,
}

struct MessageRow {
    id: i64,
    from: String,
    from_key: String,
    to: String,
    sent_ms: i64,
    acked: bool,
    payload: Vec<u8>,
    s3_key: Option<String>,
}

async fn hydrate_messages(relay: &Relay, rows: Vec<MessageRow>, include_to: bool) -> ApiResult<Vec<IncomingMessage>> {
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let bytes = match (&relay.s3, row.s3_key) {
            (Some(s3), Some(key)) => {
                let cache_key = format!("s3_msg:{key}");
                if let Some(cached) = match &relay.cache {
                    Some(c) => c.get_bytes(&cache_key).await,
                    None => None,
                } {
                    cached
                } else {
                    let fetched = s3.get_object_bytes(&key).await.map_err(ApiError::internal)?;
                    if fetched.len() <= MAX_CACHED_MESSAGE_BYTES {
                        if let Some(cache) = &relay.cache {
                            cache.set_bytes(&cache_key, &fetched, Duration::from_secs(600)).await;
                        }
                    }
                    fetched
                }
            }
            _ => row.payload,
        };
        out.push(IncomingMessage {
            id: row.id,
            from: row.from,
            from_key: row.from_key,
            to: include_to.then_some(row.to),
            sent_ms: row.sent_ms,
            acked: row.acked,
            payload: B64.encode(bytes),
        });
    }
    Ok(out)
}

async fn pending_rows(relay: &Relay, device: &str, after: i64) -> ApiResult<Vec<MessageRow>> {
    let rows = relay
        .db
        .query_all(
            "SELECT m.id, m.sender, d.public_key, m.recipient, m.sent_ms, m.acked, m.payload, m.s3_key
             FROM messages m
             JOIN devices d ON d.id = m.sender
             WHERE m.recipient = ?1 AND m.acked = 0 AND m.id > ?2 ORDER BY m.id LIMIT 100",
            &[DbVal::from(device), DbVal::from(after)],
        )
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| MessageRow {
            id: row.int(0),
            from: row.text(1),
            from_key: row.text(2),
            to: row.text(3),
            sent_ms: row.int(4),
            acked: row.bool(5),
            payload: row.bytes(6),
            s3_key: row.opt_text(7),
        })
        .collect())
}

async fn fetch_messages(State(relay): State<Arc<Relay>>, headers: HeaderMap, Query(query): Query<FetchQuery>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device_async(&headers).await?;
    let waiter = relay.waiter(&device);
    let deadline = Instant::now() + Duration::from_secs(query.wait.min(LONG_POLL_MAX));
    loop {
        let notified = waiter.notified();
        let rows = pending_rows(&relay, &device, query.after).await?;
        let left = deadline.saturating_duration_since(Instant::now());
        if !rows.is_empty() || left.is_zero() {
            let messages = hydrate_messages(&relay, rows, false).await?;
            return Ok(Json(serde_json::json!({ "messages": messages })));
        }
        let _ = tokio::time::timeout(left, notified).await;
    }
}

async fn fetch_history(State(relay): State<Arc<Relay>>, headers: HeaderMap, Query(query): Query<HistoryQuery>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device_async(&headers).await?;
    let limit = query.limit.clamp(1, 500);
    let rows = relay
        .db
        .query_all(
            "SELECT m.id, m.sender, d.public_key, m.recipient, m.sent_ms, m.acked, m.payload, m.s3_key
             FROM messages m
             JOIN devices d ON d.id = m.sender
             WHERE (m.recipient = ?1 OR m.sender = ?1) AND m.id > ?2 ORDER BY m.id LIMIT ?3",
            &[DbVal::from(device.as_str()), DbVal::from(query.after), DbVal::from(limit)],
        )
        .await?
        .into_iter()
        .map(|row| MessageRow {
            id: row.int(0),
            from: row.text(1),
            from_key: row.text(2),
            to: row.text(3),
            sent_ms: row.int(4),
            acked: row.bool(5),
            payload: row.bytes(6),
            s3_key: row.opt_text(7),
        })
        .collect();
    let messages = hydrate_messages(&relay, rows, true).await?;
    Ok(Json(serde_json::json!({ "messages": messages })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AckRequest {
    up_to: i64,
}

async fn ack_messages(State(relay): State<Arc<Relay>>, headers: HeaderMap, Json(request): Json<AckRequest>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device_async(&headers).await?;
    if relay.config.message_days == 0 {
        // Rétention indéterminée : on sort les messages de la boîte d'arrivée sans les supprimer.
        let archived = relay
            .db
            .execute(
                "UPDATE messages SET acked = 1 WHERE recipient = ?1 AND acked = 0 AND id <= ?2",
                &[DbVal::from(device.as_str()), DbVal::from(request.up_to)],
            )
            .await?;
        Ok(Json(serde_json::json!({ "archived": archived, "removed": 0 })))
    } else {
        let s3_keys: Vec<String> = relay
            .db
            .query_all(
                "SELECT s3_key FROM messages WHERE recipient = ?1 AND id <= ?2 AND s3_key IS NOT NULL",
                &[DbVal::from(device.as_str()), DbVal::from(request.up_to)],
            )
            .await?
            .into_iter()
            .filter_map(|r| r.opt_text(0))
            .collect();
        let removed = relay
            .db
            .execute(
                "DELETE FROM messages WHERE recipient = ?1 AND id <= ?2",
                &[DbVal::from(device.as_str()), DbVal::from(request.up_to)],
            )
            .await?;
        if let Some(cache) = &relay.cache {
            let cache_keys: Vec<String> = s3_keys.iter().map(|k| format!("s3_msg:{k}")).collect();
            cache.del_many(&cache_keys).await;
        }
        if let Some(s3) = &relay.s3 {
            for key in s3_keys {
                let _ = s3.delete_object(&key).await;
            }
        }
        Ok(Json(serde_json::json!({ "removed": removed })))
    }
}

async fn delete_message(State(relay): State<Arc<Relay>>, headers: HeaderMap, Path(id): Path<i64>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device_async(&headers).await?;
    let row = relay
        .db
        .query_opt(
            "SELECT s3_key FROM messages WHERE id = ?1 AND (recipient = ?2 OR sender = ?2)",
            &[DbVal::from(id), DbVal::from(device.as_str())],
        )
        .await?;
    let Some(r) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "message inconnu"));
    };
    let maybe_key = r.opt_text(0);
    relay.db.execute("DELETE FROM messages WHERE id = ?1", &[DbVal::from(id)]).await?;
    if let Some(key) = &maybe_key {
        if let Some(cache) = &relay.cache {
            cache.del(&format!("s3_msg:{key}")).await;
        }
    }
    if let (Some(s3), Some(key)) = (&relay.s3, maybe_key) {
        let _ = s3.delete_object(&key).await;
    }
    Ok(Json(serde_json::json!({ "deleted": 1 })))
}

#[derive(Deserialize)]
struct DeleteMessagesRequest {
    ids: Vec<i64>,
}

async fn delete_messages(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Json(request): Json<DeleteMessagesRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device_async(&headers).await?;
    if request.ids.is_empty() || request.ids.len() > 500 {
        return Err(ApiError::bad("1 à 500 identifiants par suppression"));
    }
    let mut deleted = 0usize;
    let mut s3_keys = Vec::new();
    for id in &request.ids {
        let row = relay
            .db
            .query_opt(
                "SELECT s3_key FROM messages WHERE id = ?1 AND (recipient = ?2 OR sender = ?2)",
                &[DbVal::from(*id), DbVal::from(device.as_str())],
            )
            .await?;
        if let Some(r) = row {
            let maybe_key = r.opt_text(0);
            relay.db.execute("DELETE FROM messages WHERE id = ?1", &[DbVal::from(*id)]).await?;
            deleted += 1;
            if let Some(key) = maybe_key {
                s3_keys.push(key);
            }
        }
    }
    if let Some(cache) = &relay.cache {
        let cache_keys: Vec<String> = s3_keys.iter().map(|k| format!("s3_msg:{k}")).collect();
        cache.del_many(&cache_keys).await;
    }
    if let Some(s3) = &relay.s3 {
        for key in s3_keys {
            let _ = s3.delete_object(&key).await;
        }
    }
    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

// ---- médias

#[derive(Deserialize)]
struct CreateBlob {
    size: u64,
    #[serde(default)]
    readers: Vec<String>,
}

async fn create_blob(State(relay): State<Arc<Relay>>, headers: HeaderMap, Json(request): Json<CreateBlob>) -> ApiResult<Json<serde_json::Value>> {
    let owner = relay.device_async(&headers).await?;
    if request.size == 0 || request.size > MAX_BLOB_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "taille de fichier refusée"));
    }
    if request.readers.len() > MAX_READERS || request.readers.iter().any(|r| !valid_device_id(r)) {
        return Err(ApiError::bad("lecteurs invalides"));
    }
    if relay.config.max_storage_bytes > 0 {
        let sum_sql = if relay.db.is_postgres() {
            "SELECT COALESCE(SUM(size), 0)::BIGINT FROM blobs WHERE owner = ?1"
        } else {
            "SELECT COALESCE(SUM(size), 0) FROM blobs WHERE owner = ?1"
        };
        let used = relay
            .db
            .query_opt(sum_sql, &[DbVal::from(owner.as_str())])
            .await?
            .map(|r| r.int(0))
            .unwrap_or(0);
        if used + request.size as i64 > relay.config.max_storage_bytes {
            return Err(ApiError::new(StatusCode::INSUFFICIENT_STORAGE, "espace de stockage épuisé"));
        }
    }
    let id = random_hex(16);
    let (s3_key, s3_upload_id) = if let Some(s3) = &relay.s3 {
        let key = format!("blobs/{id}");
        let upload_id = s3.create_multipart_upload(&key, "application/octet-stream").await.map_err(ApiError::internal)?;
        (Some(key), Some(upload_id))
    } else {
        (None, None)
    };
    let reader_sql = if relay.db.is_postgres() {
        "INSERT INTO blob_readers (blob, device) VALUES (?1, ?2) ON CONFLICT (blob, device) DO NOTHING"
    } else {
        "INSERT OR IGNORE INTO blob_readers (blob, device) VALUES (?1, ?2)"
    };
    let mut stmts = Vec::with_capacity(request.readers.len() + 2);
    stmts.push(TxStmt::new(
        "INSERT INTO blobs (id, owner, size, received, next_part, complete, created, s3_key, s3_upload_id) VALUES (?1, ?2, ?3, 0, 0, 0, ?4, ?5, ?6)",
        vec![
            DbVal::from(id.as_str()),
            DbVal::from(owner.as_str()),
            DbVal::from(request.size as i64),
            DbVal::from(now_ms()),
            DbVal::from(s3_key.clone()),
            DbVal::from(s3_upload_id.clone()),
        ],
    ));
    for reader in request.readers.iter().chain(std::iter::once(&owner)) {
        stmts.push(TxStmt::new(
            reader_sql,
            vec![DbVal::from(id.as_str()), DbVal::from(reader.as_str())],
        ));
    }
    if let Err(error) = relay.db.execute_tx(&stmts).await {
        if let (Some(s3), Some(key), Some(uid)) = (&relay.s3, &s3_key, &s3_upload_id) {
            let _ = s3.abort_multipart_upload(key, uid).await;
        }
        return Err(error.into());
    }
    if relay.s3.is_none() {
        tokio::fs::File::create(relay.blobs.join(&id)).await?;
    }
    Ok(Json(serde_json::json!({ "blobId": id, "partBytes": PART_BYTES })))
}

async fn upload_part(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Path((id, n)): Path<(String, i64)>,
    body: Bytes,
) -> ApiResult<Json<serde_json::Value>> {
    let owner = relay.device_async(&headers).await?;
    if !valid_blob_id(&id) {
        return Err(ApiError::bad("fichier invalide"));
    }
    if !relay.uploading.lock().unwrap_or_else(|p| p.into_inner()).insert(id.clone()) {
        return Err(ApiError::new(StatusCode::CONFLICT, "morceau déjà en cours d'envoi"));
    }
    let _guard = UploadGuard { relay: &relay, id: id.clone() };
    let row = relay
        .db
        .query_opt(
            "SELECT owner, size, received, next_part, complete, s3_key, s3_upload_id FROM blobs WHERE id = ?1",
            &[DbVal::from(id.as_str())],
        )
        .await?;
    let (size, received, next, s3_key, s3_upload_id) = match row {
        Some(r) if r.text(0) == owner && !r.bool(4) => (r.int(1), r.int(2), r.int(3), r.opt_text(5), r.opt_text(6)),
        Some(r) if r.text(0) == owner => return Err(ApiError::new(StatusCode::CONFLICT, "fichier déjà complet")),
        _ => return Err(ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu")),
    };
    if n < next {
        return Ok(Json(serde_json::json!({ "received": received })));
    }
    if n != next || body.is_empty() || body.len() > PART_BYTES || received + body.len() as i64 > size {
        return Err(ApiError::bad("morceau inattendu"));
    }
    let body_len = body.len() as i64;
    if let (Some(s3), Some(key), Some(upload_id)) = (&relay.s3, &s3_key, &s3_upload_id) {
        let part_number = (n + 1) as u32;
        let etag = s3.upload_part(key, upload_id, part_number, body.to_vec()).await.map_err(ApiError::internal)?;
        let received = received + body_len;
        let upsert_sql = if relay.db.is_postgres() {
            "INSERT INTO blob_parts (blob, part_number, etag) VALUES (?1, ?2, ?3)
             ON CONFLICT (blob, part_number) DO UPDATE SET etag = excluded.etag"
        } else {
            "INSERT OR REPLACE INTO blob_parts (blob, part_number, etag) VALUES (?1, ?2, ?3)"
        };
        let stmts = vec![
            TxStmt::new(
                upsert_sql,
                vec![DbVal::from(id.as_str()), DbVal::from(part_number as i64), DbVal::from(etag)],
            ),
            TxStmt::new(
                "UPDATE blobs SET received = ?2, next_part = ?3 WHERE id = ?1",
                vec![DbVal::from(id.as_str()), DbVal::from(received), DbVal::from(n + 1)],
            ),
        ];
        relay.db.execute_tx(&stmts).await?;
        Ok(Json(serde_json::json!({ "received": received })))
    } else {
        let mut file = tokio::fs::OpenOptions::new().append(true).open(relay.blobs.join(&id)).await?;
        file.write_all(&body).await?;
        file.flush().await?;
        let received = received + body_len;
        relay
            .db
            .execute(
                "UPDATE blobs SET received = ?2, next_part = ?3 WHERE id = ?1",
                &[DbVal::from(id.as_str()), DbVal::from(received), DbVal::from(n + 1)],
            )
            .await?;
        Ok(Json(serde_json::json!({ "received": received })))
    }
}

async fn complete_blob(State(relay): State<Arc<Relay>>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Json<serde_json::Value>> {
    let owner = relay.device_async(&headers).await?;
    let row = relay
        .db
        .query_opt(
            "SELECT owner, size, received, s3_key, s3_upload_id FROM blobs WHERE id = ?1",
            &[DbVal::from(id.as_str())],
        )
        .await?;
    let (size, s3_key, s3_upload_id, parts) = match row {
        Some(r) if r.text(0) == owner && r.int(1) == r.int(2) => {
            let parts: Vec<(u32, String)> = relay
                .db
                .query_all(
                    "SELECT part_number, etag FROM blob_parts WHERE blob = ?1 ORDER BY part_number",
                    &[DbVal::from(id.as_str())],
                )
                .await?
                .into_iter()
                .map(|p| (p.int(0) as u32, p.text(1)))
                .collect();
            (r.int(1), r.opt_text(3), r.opt_text(4), parts)
        }
        Some(r) if r.text(0) == owner => return Err(ApiError::bad("fichier incomplet")),
        _ => return Err(ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu")),
    };
    if let (Some(s3), Some(key), Some(upload_id)) = (&relay.s3, &s3_key, &s3_upload_id) {
        s3.complete_multipart_upload(key, upload_id, &parts).await.map_err(ApiError::internal)?;
    }
    relay
        .db
        .execute("UPDATE blobs SET complete = 1, s3_upload_id = NULL WHERE id = ?1", &[DbVal::from(id.as_str())])
        .await?;
    relay
        .db
        .execute("DELETE FROM blob_parts WHERE blob = ?1", &[DbVal::from(id.as_str())])
        .await?;
    Ok(Json(serde_json::json!({ "size": size })))
}

async fn download_blob(State(relay): State<Arc<Relay>>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Response> {
    let device = relay.device_async(&headers).await?;
    if !valid_blob_id(&id) {
        return Err(ApiError::bad("fichier invalide"));
    }
    let row = relay
        .db
        .query_opt(
            "SELECT b.size, b.s3_key FROM blobs b JOIN blob_readers r ON r.blob = b.id WHERE b.id = ?1 AND b.complete = 1 AND r.device = ?2",
            &[DbVal::from(id.as_str()), DbVal::from(device.as_str())],
        )
        .await?;
    let r = row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu"))?;
    let (size, s3_key) = (r.int(0), r.opt_text(1));
    if let (Some(s3), Some(key)) = (&relay.s3, s3_key) {
        let resp = s3.get_object_stream(&key).await.map_err(ApiError::internal)?;
        let body = Body::from_stream(resp.bytes_stream());
        Ok(([(header::CONTENT_TYPE, "application/octet-stream".to_string()), (header::CONTENT_LENGTH, size.to_string())], body).into_response())
    } else {
        let file = tokio::fs::File::open(relay.blobs.join(&id)).await?;
        let body = Body::from_stream(tokio_util::io::ReaderStream::new(file));
        Ok(([(header::CONTENT_TYPE, "application/octet-stream".to_string()), (header::CONTENT_LENGTH, size.to_string())], body).into_response())
    }
}

async fn delete_blob(State(relay): State<Arc<Relay>>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device_async(&headers).await?;
    if !valid_blob_id(&id) {
        return Err(ApiError::bad("fichier invalide"));
    }
    let row = relay
        .db
        .query_opt(
            "SELECT owner, s3_key, s3_upload_id FROM blobs WHERE id = ?1",
            &[DbVal::from(id.as_str())],
        )
        .await?;
    let (s3_key, s3_upload_id) = match row {
        Some(r) if r.text(0) == device => {
            let s3_key = r.opt_text(1);
            let s3_upload_id = r.opt_text(2);
            relay.db.execute("DELETE FROM blobs WHERE id = ?1", &[DbVal::from(id.as_str())]).await?;
            (s3_key, s3_upload_id)
        }
        Some(_) => return Err(ApiError::new(StatusCode::FORBIDDEN, "seul l'auteur peut supprimer ce fichier")),
        None => return Err(ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu")),
    };
    if let (Some(s3), Some(key)) = (&relay.s3, &s3_key) {
        if let Some(uid) = &s3_upload_id {
            let _ = s3.abort_multipart_upload(key, uid).await;
        } else {
            let _ = s3.delete_object(key).await;
        }
    }
    let _ = std::fs::remove_file(relay.blobs.join(&id));
    Ok(Json(serde_json::json!({ "deleted": true })))
}

// ------------------------------------------------------------------ côté client (tests, app)

pub fn prove(device_secret: &SecretKey, relay_key: &PublicKey, challenge: &[u8], device_id: &str) -> (String, String) {
    use crypto_box::aead::AeadCore;
    let nonce = SalsaBox::generate_nonce(&mut OsRng);
    let sealed = SalsaBox::new(relay_key, device_secret)
        .encrypt(&nonce, proof_plaintext(challenge, device_id).as_slice())
        .expect("chiffrement");
    (B64.encode(nonce), B64.encode(sealed))
}

pub fn spawn_local(dir: &FsPath) -> anyhow::Result<std::net::SocketAddr> {
    let relay = Relay::open(dir)?;
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let address = listener.local_addr()?;
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("runtime");
        runtime.block_on(async move {
            let listener = tokio::net::TcpListener::from_std(listener).expect("écoute");
            let _ = axum::serve(listener, router(relay)).await;
        });
    });
    Ok(address)
}

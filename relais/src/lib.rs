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
pub mod discord;
pub mod profile;
pub mod s3;
pub mod social;

use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use crypto_box::{
    aead::{Aead, OsRng},
    Nonce, PublicKey, SalsaBox, SecretKey,
};
use rand::RngCore;
use discord::{DiscordConfig, DiscordFlow};
use rusqlite::{params, Connection, OptionalExtension};
use s3::{S3Client, S3Config};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::{Path as FsPath, PathBuf},
    sync::{Arc, Mutex},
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
    pub s3: Option<S3Config>,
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
            s3: None,
            discord: None,
        }
    }
}

impl RelayConfig {
    pub fn from_env() -> Self {
        fn env_i64(key: &str, default: i64) -> i64 {
            std::env::var(key).ok().and_then(|v| v.trim().parse::<i64>().ok()).filter(|&v| v >= 0).unwrap_or(default)
        }
        Self {
            message_days: env_i64("MAGICPLUS_RELAIS_MESSAGE_DAYS", MESSAGE_DAYS),
            blob_days: env_i64("MAGICPLUS_RELAIS_BLOB_DAYS", BLOB_DAYS),
            max_storage_bytes: env_i64("MAGICPLUS_RELAIS_MAX_STORAGE_BYTES", MAX_STORAGE_BYTES),
            max_pending_bytes: env_i64("MAGICPLUS_RELAIS_MAX_PENDING_BYTES", MAX_PENDING_BYTES),
            max_pending_messages: env_i64("MAGICPLUS_RELAIS_MAX_PENDING_MESSAGES", MAX_PENDING_MESSAGES),
            s3: S3Config::from_env(),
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

fn ensure_column(db: &Connection, table: &str, column: &str, definition: &str) -> anyhow::Result<()> {
    let mut stmt = db.prepare(&format!("PRAGMA table_info({table})"))?;
    let exists = stmt.query_map([], |row| row.get::<_, String>(1))?.filter_map(Result::ok).any(|name| name == column);
    if !exists {
        db.execute(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"), [])?;
    }
    Ok(())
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

impl From<rusqlite::Error> for ApiError {
    fn from(error: rusqlite::Error) -> Self {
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
    db: Mutex<Connection>,
    blobs: PathBuf,
    secret: SecretKey,
    config: RelayConfig,
    s3: Option<S3Client>,
    /// Défis en cours (en base64) → appareil et échéance.
    challenges: Mutex<HashMap<String, (String, Instant)>>,
    sessions: Mutex<HashMap<String, (String, Instant)>>,
    /// Réveil des relevés en attente, par appareil.
    waiters: Mutex<HashMap<String, Arc<Notify>>>,
    /// Essais de connexion ratés récents, par compte (et par appareil sur ce compte).
    failures: Mutex<HashMap<String, Vec<Instant>>>,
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

impl Relay {
    /// Ouvre (ou crée) le relais dans `dir` avec la configuration par défaut (stockage local).
    pub fn open(dir: &FsPath) -> anyhow::Result<Arc<Self>> {
        Self::open_with_config(dir, RelayConfig::default())
    }

    /// Ouvre (ou crée) le relais dans `dir` avec une configuration explicite (S3, rétention…).
    pub fn open_with_config(dir: &FsPath, config: RelayConfig) -> anyhow::Result<Arc<Self>> {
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
        let s3 = match config.s3.clone() {
            Some(s3_cfg) => Some(S3Client::new(s3_cfg)?),
            None => None,
        };
        let db = Connection::open(dir.join("relais.db"))?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS devices (
                 id TEXT PRIMARY KEY, public_key TEXT NOT NULL, created INTEGER NOT NULL, last_seen INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS messages (
                 id INTEGER PRIMARY KEY AUTOINCREMENT, recipient TEXT NOT NULL, sender TEXT NOT NULL,
                 sent_ms INTEGER NOT NULL, payload BLOB NOT NULL);
             CREATE INDEX IF NOT EXISTS messages_recipient ON messages (recipient, id);
             CREATE TABLE IF NOT EXISTS blobs (
                 id TEXT PRIMARY KEY, owner TEXT NOT NULL, size INTEGER NOT NULL, received INTEGER NOT NULL,
                 next_part INTEGER NOT NULL, complete INTEGER NOT NULL, created INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS blob_readers (
                 blob TEXT NOT NULL REFERENCES blobs (id) ON DELETE CASCADE, device TEXT NOT NULL,
                 PRIMARY KEY (blob, device));
             CREATE TABLE IF NOT EXISTS blob_parts (
                 blob TEXT NOT NULL REFERENCES blobs (id) ON DELETE CASCADE,
                 part_number INTEGER NOT NULL, etag TEXT NOT NULL,
                 PRIMARY KEY (blob, part_number));",
        )?;
        // Migrations idempotentes pour les bases existantes.
        ensure_column(&db, "messages", "acked", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(&db, "messages", "size", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(&db, "messages", "s3_key", "TEXT")?;
        ensure_column(&db, "blobs", "s3_key", "TEXT")?;
        ensure_column(&db, "blobs", "s3_upload_id", "TEXT")?;
        ensure_column(&db, "devices", "name", "TEXT NOT NULL DEFAULT ''")?;
        ensure_column(&db, "devices", "platform", "TEXT NOT NULL DEFAULT ''")?;
        db.execute_batch(
            "CREATE INDEX IF NOT EXISTS messages_recipient_acked ON messages (recipient, acked, id);
             CREATE INDEX IF NOT EXISTS messages_sender ON messages (sender, id);",
        )?;
        db.execute_batch(accounts::SCHEMA)?;
        db.execute_batch(discord::SCHEMA)?;
        db.execute_batch(profile::SCHEMA)?;
        profile::migrate(&db)?;
        db.execute_batch(social::SCHEMA)?;
        Ok(Arc::new(Self {
            db: Mutex::new(db),
            blobs: dir.join("blobs"),
            secret,
            config,
            s3,
            challenges: Mutex::default(),
            sessions: Mutex::default(),
            waiters: Mutex::default(),
            failures: Mutex::default(),
            uploading: Mutex::default(),
            discord_flows: Mutex::default(),
        }))
    }

    pub fn public_key(&self) -> PublicKey {
        self.secret.public_key()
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

    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn waiter(&self, device: &str) -> Arc<Notify> {
        self.waiters.lock().unwrap_or_else(|p| p.into_inner()).entry(device.to_string()).or_default().clone()
    }

    /// Appareil de la session (`Authorization: Bearer …`).
    fn device(&self, headers: &HeaderMap) -> ApiResult<String> {
        let token = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "session manquante"))?;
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
        {
            let db = self.db();
            if self.config.message_days > 0 {
                let cutoff = now - self.config.message_days * 86_400_000;
                let mut stmt = db.prepare("SELECT id, s3_key FROM messages WHERE sent_ms < ?1")?;
                let rows = stmt
                    .query_map(params![cutoff], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?)))?
                    .collect::<Result<Vec<_>, _>>()?;
                for (id, key) in rows {
                    db.execute("DELETE FROM messages WHERE id = ?1", params![id])?;
                    if let Some(k) = key {
                        msg_s3_keys.push(k);
                    }
                }
            }
            let incomplete_cutoff = now - 86_400_000;
            let mut stmt = if self.config.blob_days > 0 {
                db.prepare("SELECT id, s3_key, s3_upload_id FROM blobs WHERE created < ?1 OR (complete = 0 AND created < ?2)")?
            } else {
                db.prepare("SELECT id, s3_key, s3_upload_id FROM blobs WHERE complete = 0 AND created < ?1")?
            };
            let rows = if self.config.blob_days > 0 {
                let blob_cutoff = now - self.config.blob_days * 86_400_000;
                stmt.query_map(params![blob_cutoff, incomplete_cutoff], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?, row.get::<_, Option<String>>(2)?))
                })?
                .collect::<Result<Vec<_>, _>>()?
            } else {
                stmt.query_map(params![incomplete_cutoff], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?, row.get::<_, Option<String>>(2)?))
                })?
                .collect::<Result<Vec<_>, _>>()?
            };
            for (id, key, upload_id) in rows {
                db.execute("DELETE FROM blobs WHERE id = ?1", params![id])?;
                blob_cleanup.push((id, key, upload_id));
            }
        }
        if let Some(s3) = &self.s3 {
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
        Ok(())
    }
}

// ------------------------------------------------------------------ routes

fn origin_allowed(origin: &str, extra: &[String]) -> bool {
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
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |value, _| {
            value.to_str().map(|s| origin_allowed(s, &extra)).unwrap_or(false)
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
    storage: &'static str,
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
        storage: relay.storage_kind(),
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

async fn challenge(State(relay): State<Arc<Relay>>, Json(request): Json<ChallengeRequest>) -> ApiResult<Json<serde_json::Value>> {
    if !valid_device_id(&request.device_id) {
        return Err(ApiError::bad("identifiant d'appareil invalide"));
    }
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let mut challenges = relay.challenges.lock().unwrap_or_else(|p| p.into_inner());
    if challenges.len() > 100_000 {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "trop de demandes"));
    }
    let encoded = B64.encode(bytes);
    challenges.insert(encoded.clone(), (request.device_id, Instant::now() + CHALLENGE));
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

async fn session(State(relay): State<Arc<Relay>>, Json(request): Json<SessionRequest>) -> ApiResult<Json<serde_json::Value>> {
    let refused = || ApiError::new(StatusCode::UNAUTHORIZED, "preuve refusée");
    let public = decode_key(&request.public_key).ok_or_else(|| ApiError::bad("clé publique invalide"))?;
    relay
        .challenges
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .remove(&request.challenge)
        .filter(|(device, until)| *device == request.device_id && *until > Instant::now())
        .ok_or_else(refused)?;
    let expected = B64.decode(&request.challenge).map_err(|_| refused())?;
    let nonce: [u8; 24] = B64.decode(&request.nonce).ok().and_then(|n| n.try_into().ok()).ok_or_else(refused)?;
    let proof = B64.decode(&request.proof).map_err(|_| refused())?;
    let plain = SalsaBox::new(&public, &relay.secret).decrypt(Nonce::from_slice(&nonce), proof.as_slice()).map_err(|_| refused())?;
    if plain != proof_plaintext(&expected, &request.device_id) {
        return Err(refused());
    }
    {
        let db = relay.db();
        let known: Option<String> =
            db.query_row("SELECT public_key FROM devices WHERE id = ?1", params![request.device_id], |row| row.get(0)).optional()?;
        let key = B64.encode(public.as_bytes());
        match known {
            Some(stored) if stored != key => {
                return Err(ApiError::new(StatusCode::CONFLICT, "cet identifiant appartient à une autre clé"));
            }
            Some(_) => {
                db.execute("UPDATE devices SET last_seen = ?2 WHERE id = ?1", params![request.device_id, now_ms()])?;
            }
            None => {
                db.execute(
                    "INSERT INTO devices (id, public_key, created, last_seen) VALUES (?1, ?2, ?3, ?3)",
                    params![request.device_id, key, now_ms()],
                )?;
            }
        }
    }
    let token = random_hex(32);
    relay
        .sessions
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(token.clone(), (request.device_id, Instant::now() + SESSION));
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
    let sender = relay.device(&headers)?;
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
    // Si S3 est configuré, les paquets chiffrés sont enregistrés dans S3 (Garage) et SQLite garde
    // seulement les métadonnées + clé S3.
    let mut prepared: Vec<(String, Vec<u8>, i64, Option<String>)> = Vec::with_capacity(decoded.len());
    if let Some(s3) = &relay.s3 {
        for (to, payload) in decoded {
            let size = payload.len() as i64;
            let s3_key = format!("messages/{to}/{}-{}.bin", now, random_hex(12));
            s3.put_object(&s3_key, payload, "application/octet-stream").await.map_err(ApiError::internal)?;
            prepared.push((to, Vec::new(), size, Some(s3_key)));
        }
    } else {
        for (to, payload) in decoded {
            let size = payload.len() as i64;
            prepared.push((to, payload, size, None));
        }
    }
    let result: ApiResult<Vec<(i64, String)>> = (|| {
        let mut db = relay.db();
        let transaction = db.transaction()?;
        let mut saved = Vec::with_capacity(prepared.len());
        for (to, payload, size, s3_key) in &prepared {
            let known: bool = transaction.query_row("SELECT EXISTS (SELECT 1 FROM devices WHERE id = ?1)", params![to], |row| row.get(0))?;
            if !known {
                return Err(ApiError::new(StatusCode::NOT_FOUND, format!("appareil inconnu du relais : {to}")));
            }
            if relay.config.max_pending_messages > 0 || relay.config.max_pending_bytes > 0 {
                let (count, bytes): (i64, i64) = transaction.query_row(
                    "SELECT COUNT(*), COALESCE(SUM(CASE WHEN size > 0 THEN size ELSE LENGTH(payload) END), 0) FROM messages WHERE recipient = ?1 AND acked = 0",
                    params![to],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;
                let over_count = relay.config.max_pending_messages > 0 && count >= relay.config.max_pending_messages;
                let over_bytes = relay.config.max_pending_bytes > 0 && bytes + *size > relay.config.max_pending_bytes;
                if over_count || over_bytes {
                    return Err(ApiError::new(StatusCode::INSUFFICIENT_STORAGE, format!("boîte aux lettres pleine : {to}")));
                }
            }
            transaction.execute(
                "INSERT INTO messages (recipient, sender, sent_ms, payload, acked, size, s3_key) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6)",
                params![to, sender, now, payload, size, s3_key],
            )?;
            saved.push((transaction.last_insert_rowid(), to.clone()));
        }
        transaction.commit()?;
        Ok(saved)
    })();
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
            return Err(error);
        }
    };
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
            (Some(s3), Some(key)) => s3.get_object_bytes(&key).await.map_err(ApiError::internal)?,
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

fn pending_rows(relay: &Relay, device: &str, after: i64) -> ApiResult<Vec<MessageRow>> {
    let db = relay.db();
    let mut statement = db.prepare(
        "SELECT m.id, m.sender, d.public_key, m.recipient, m.sent_ms, m.acked, m.payload, m.s3_key
         FROM messages m
         JOIN devices d ON d.id = m.sender
         WHERE m.recipient = ?1 AND m.acked = 0 AND m.id > ?2 ORDER BY m.id LIMIT 100",
    )?;
    let rows = statement
        .query_map(params![device, after], |row| {
            Ok(MessageRow {
                id: row.get(0)?,
                from: row.get(1)?,
                from_key: row.get(2)?,
                to: row.get(3)?,
                sent_ms: row.get(4)?,
                acked: row.get::<_, i64>(5)? != 0,
                payload: row.get(6)?,
                s3_key: row.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

async fn fetch_messages(State(relay): State<Arc<Relay>>, headers: HeaderMap, Query(query): Query<FetchQuery>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device(&headers)?;
    let waiter = relay.waiter(&device);
    let deadline = Instant::now() + Duration::from_secs(query.wait.min(LONG_POLL_MAX));
    loop {
        let notified = waiter.notified();
        let rows = pending_rows(&relay, &device, query.after)?;
        let left = deadline.saturating_duration_since(Instant::now());
        if !rows.is_empty() || left.is_zero() {
            let messages = hydrate_messages(&relay, rows, false).await?;
            return Ok(Json(serde_json::json!({ "messages": messages })));
        }
        let _ = tokio::time::timeout(left, notified).await;
    }
}

async fn fetch_history(State(relay): State<Arc<Relay>>, headers: HeaderMap, Query(query): Query<HistoryQuery>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device(&headers)?;
    let limit = query.limit.clamp(1, 500);
    let rows = {
        let db = relay.db();
        let mut statement = db.prepare(
            "SELECT m.id, m.sender, d.public_key, m.recipient, m.sent_ms, m.acked, m.payload, m.s3_key
             FROM messages m
             JOIN devices d ON d.id = m.sender
             WHERE (m.recipient = ?1 OR m.sender = ?1) AND m.id > ?2 ORDER BY m.id LIMIT ?3",
        )?;
        let rows = statement
            .query_map(params![device, query.after, limit], |row| {
                Ok(MessageRow {
                    id: row.get(0)?,
                    from: row.get(1)?,
                    from_key: row.get(2)?,
                    to: row.get(3)?,
                    sent_ms: row.get(4)?,
                    acked: row.get::<_, i64>(5)? != 0,
                    payload: row.get(6)?,
                    s3_key: row.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };
    let messages = hydrate_messages(&relay, rows, true).await?;
    Ok(Json(serde_json::json!({ "messages": messages })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AckRequest {
    up_to: i64,
}

async fn ack_messages(State(relay): State<Arc<Relay>>, headers: HeaderMap, Json(request): Json<AckRequest>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device(&headers)?;
    if relay.config.message_days == 0 {
        // Rétention indéterminée : on sort les messages de la boîte d'arrivée sans les supprimer.
        let archived = relay.db().execute(
            "UPDATE messages SET acked = 1 WHERE recipient = ?1 AND acked = 0 AND id <= ?2",
            params![device, request.up_to],
        )?;
        Ok(Json(serde_json::json!({ "archived": archived, "removed": 0 })))
    } else {
        let s3_keys: Vec<String> = {
            let db = relay.db();
            let mut stmt = db.prepare("SELECT s3_key FROM messages WHERE recipient = ?1 AND id <= ?2 AND s3_key IS NOT NULL")?;
            let keys = stmt.query_map(params![device, request.up_to], |row| row.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            keys
        };
        let removed = relay.db().execute("DELETE FROM messages WHERE recipient = ?1 AND id <= ?2", params![device, request.up_to])?;
        if let Some(s3) = &relay.s3 {
            for key in s3_keys {
                let _ = s3.delete_object(&key).await;
            }
        }
        Ok(Json(serde_json::json!({ "removed": removed })))
    }
}

async fn delete_message(State(relay): State<Arc<Relay>>, headers: HeaderMap, Path(id): Path<i64>) -> ApiResult<Json<serde_json::Value>> {
    let device = relay.device(&headers)?;
    let s3_key: Option<Option<String>> = {
        let db = relay.db();
        let row: Option<Option<String>> = db
            .query_row(
                "SELECT s3_key FROM messages WHERE id = ?1 AND (recipient = ?2 OR sender = ?2)",
                params![id, device],
                |row| row.get(0),
            )
            .optional()?;
        if row.is_some() {
            db.execute("DELETE FROM messages WHERE id = ?1", params![id])?;
        }
        row
    };
    let Some(maybe_key) = s3_key else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "message inconnu"));
    };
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
    let device = relay.device(&headers)?;
    if request.ids.is_empty() || request.ids.len() > 500 {
        return Err(ApiError::bad("1 à 500 identifiants par suppression"));
    }
    let mut deleted = 0usize;
    let mut s3_keys = Vec::new();
    {
        let db = relay.db();
        for id in &request.ids {
            let row: Option<Option<String>> = db
                .query_row(
                    "SELECT s3_key FROM messages WHERE id = ?1 AND (recipient = ?2 OR sender = ?2)",
                    params![id, device],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(maybe_key) = row {
                db.execute("DELETE FROM messages WHERE id = ?1", params![id])?;
                deleted += 1;
                if let Some(key) = maybe_key {
                    s3_keys.push(key);
                }
            }
        }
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
    let owner = relay.device(&headers)?;
    if request.size == 0 || request.size > MAX_BLOB_BYTES {
        return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "taille de fichier refusée"));
    }
    if request.readers.len() > MAX_READERS || request.readers.iter().any(|r| !valid_device_id(r)) {
        return Err(ApiError::bad("lecteurs invalides"));
    }
    if relay.config.max_storage_bytes > 0 {
        let used: i64 = relay.db().query_row("SELECT COALESCE(SUM(size), 0) FROM blobs WHERE owner = ?1", params![owner], |row| row.get(0))?;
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
    let db_result: ApiResult<()> = (|| {
        let mut db = relay.db();
        let transaction = db.transaction()?;
        transaction.execute(
            "INSERT INTO blobs (id, owner, size, received, next_part, complete, created, s3_key, s3_upload_id) VALUES (?1, ?2, ?3, 0, 0, 0, ?4, ?5, ?6)",
            params![id, owner, request.size as i64, now_ms(), s3_key, s3_upload_id],
        )?;
        for reader in request.readers.iter().chain(std::iter::once(&owner)) {
            transaction.execute("INSERT OR IGNORE INTO blob_readers (blob, device) VALUES (?1, ?2)", params![id, reader])?;
        }
        transaction.commit()?;
        Ok(())
    })();
    if let Err(error) = db_result {
        if let (Some(s3), Some(key), Some(uid)) = (&relay.s3, &s3_key, &s3_upload_id) {
            let _ = s3.abort_multipart_upload(key, uid).await;
        }
        return Err(error);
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
    let owner = relay.device(&headers)?;
    if !valid_blob_id(&id) {
        return Err(ApiError::bad("fichier invalide"));
    }
    if !relay.uploading.lock().unwrap_or_else(|p| p.into_inner()).insert(id.clone()) {
        return Err(ApiError::new(StatusCode::CONFLICT, "morceau déjà en cours d'envoi"));
    }
    let _guard = UploadGuard { relay: &relay, id: id.clone() };
    let (size, received, next, s3_key, s3_upload_id) = {
        let db = relay.db();
        struct BlobPartRow {
            owner: String,
            size: i64,
            received: i64,
            next: i64,
            complete: bool,
            s3_key: Option<String>,
            s3_upload_id: Option<String>,
        }
        let row: Option<BlobPartRow> = db
            .query_row(
                "SELECT owner, size, received, next_part, complete, s3_key, s3_upload_id FROM blobs WHERE id = ?1",
                params![id],
                |row| {
                    Ok(BlobPartRow {
                        owner: row.get(0)?,
                        size: row.get(1)?,
                        received: row.get(2)?,
                        next: row.get(3)?,
                        complete: row.get(4)?,
                        s3_key: row.get(5)?,
                        s3_upload_id: row.get(6)?,
                    })
                },
            )
            .optional()?;
        match row {
            Some(r) if r.owner == owner && !r.complete => (r.size, r.received, r.next, r.s3_key, r.s3_upload_id),
            Some(r) if r.owner == owner => return Err(ApiError::new(StatusCode::CONFLICT, "fichier déjà complet")),
            _ => return Err(ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu")),
        }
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
        let mut db = relay.db();
        let transaction = db.transaction()?;
        transaction.execute(
            "INSERT OR REPLACE INTO blob_parts (blob, part_number, etag) VALUES (?1, ?2, ?3)",
            params![id, part_number as i64, etag],
        )?;
        transaction.execute("UPDATE blobs SET received = ?2, next_part = ?3 WHERE id = ?1", params![id, received, n + 1])?;
        transaction.commit()?;
        Ok(Json(serde_json::json!({ "received": received })))
    } else {
        let mut file = tokio::fs::OpenOptions::new().append(true).open(relay.blobs.join(&id)).await?;
        file.write_all(&body).await?;
        file.flush().await?;
        let received = received + body_len;
        relay.db().execute("UPDATE blobs SET received = ?2, next_part = ?3 WHERE id = ?1", params![id, received, n + 1])?;
        Ok(Json(serde_json::json!({ "received": received })))
    }
}

async fn complete_blob(State(relay): State<Arc<Relay>>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Json<serde_json::Value>> {
    let owner = relay.device(&headers)?;
    let (size, s3_key, s3_upload_id, parts) = {
        let db = relay.db();
        struct BlobCompleteRow {
            owner: String,
            size: i64,
            received: i64,
            s3_key: Option<String>,
            s3_upload_id: Option<String>,
        }
        let row: Option<BlobCompleteRow> = db
            .query_row("SELECT owner, size, received, s3_key, s3_upload_id FROM blobs WHERE id = ?1", params![id], |row| {
                Ok(BlobCompleteRow {
                    owner: row.get(0)?,
                    size: row.get(1)?,
                    received: row.get(2)?,
                    s3_key: row.get(3)?,
                    s3_upload_id: row.get(4)?,
                })
            })
            .optional()?;
        match row {
            Some(r) if r.owner == owner && r.size == r.received => {
                let mut stmt = db.prepare("SELECT part_number, etag FROM blob_parts WHERE blob = ?1 ORDER BY part_number")?;
                let parts = stmt
                    .query_map(params![id], |row| Ok((row.get::<_, i64>(0)? as u32, row.get::<_, String>(1)?)))?
                    .collect::<Result<Vec<_>, _>>()?;
                (r.size, r.s3_key, r.s3_upload_id, parts)
            }
            Some(r) if r.owner == owner => return Err(ApiError::bad("fichier incomplet")),
            _ => return Err(ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu")),
        }
    };
    if let (Some(s3), Some(key), Some(upload_id)) = (&relay.s3, &s3_key, &s3_upload_id) {
        s3.complete_multipart_upload(key, upload_id, &parts).await.map_err(ApiError::internal)?;
    }
    let db = relay.db();
    db.execute("UPDATE blobs SET complete = 1, s3_upload_id = NULL WHERE id = ?1", params![id])?;
    db.execute("DELETE FROM blob_parts WHERE blob = ?1", params![id])?;
    Ok(Json(serde_json::json!({ "size": size })))
}

async fn download_blob(State(relay): State<Arc<Relay>>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Response> {
    let device = relay.device(&headers)?;
    if !valid_blob_id(&id) {
        return Err(ApiError::bad("fichier invalide"));
    }
    let row: Option<(i64, Option<String>)> = relay
        .db()
        .query_row(
            "SELECT b.size, b.s3_key FROM blobs b JOIN blob_readers r ON r.blob = b.id WHERE b.id = ?1 AND b.complete = 1 AND r.device = ?2",
            params![id, device],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let (size, s3_key) = row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu"))?;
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
    let device = relay.device(&headers)?;
    if !valid_blob_id(&id) {
        return Err(ApiError::bad("fichier invalide"));
    }
    let row: Option<(Option<String>, Option<String>)> = {
        let db = relay.db();
        let row: Option<(String, Option<String>, Option<String>)> = db
            .query_row("SELECT owner, s3_key, s3_upload_id FROM blobs WHERE id = ?1", params![id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .optional()?;
        match row {
            Some((owner, s3_key, s3_upload_id)) if owner == device => {
                db.execute("DELETE FROM blobs WHERE id = ?1", params![id])?;
                Some((s3_key, s3_upload_id))
            }
            Some(_) => return Err(ApiError::new(StatusCode::FORBIDDEN, "seul l'auteur peut supprimer ce fichier")),
            None => None,
        }
    };
    let Some((s3_key, s3_upload_id)) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "fichier inconnu"));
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

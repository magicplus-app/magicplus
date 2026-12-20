//! Profils personnalisés côté serveur pour les comptes Discord MagicPlus.
//!
//! Tout est persisté sur le relais (PostgreSQL en production, fallback SQLite en local) et les médias
//! importés (avatar personnalisé, bannière, et futurs assets) sont stockés sur S3 (Garage) s'il est
//! configuré, sinon sur le disque local du relais.
//!
//! Routes :
//! - `GET    /v1/profile/me`              : profil complet du compte lié à la session d'appareil
//! - `PUT    /v1/profile/me`              : mise à jour des champs du profil (validés côté serveur)
//! - `POST   /v1/profile/me/media/{kind}` : import binaire d'un média (`avatar` | `banner`, <= 6 Mo)
//! - `DELETE /v1/profile/me/media/{kind}` : retrait d'un média personnalisé
//! - `GET    /v1/profile/media/{id}`      : lecture publique immuable par identifiant 128 bits
//! - `GET    /v1/users/{id}/profile`      : profil public d'un autre compte Discord

use crate::{cache::MAX_CACHED_MEDIA_BYTES, db::DbVal, now_ms, random_hex, valid_blob_id, ApiError, ApiResult, Relay};
use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};

pub const MAX_PROFILE_MEDIA_BYTES: usize = 6 * 1024 * 1024;
pub const MAX_DISPLAY_NAME: usize = 40;
pub const MAX_PRONOUNS: usize = 40;
pub const MAX_CUSTOM_STATUS: usize = 80;
pub const MAX_BIO: usize = 190;
pub const MAX_ASSET_ID: usize = 64;

pub const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS discord_profiles (
        discord_id TEXT PRIMARY KEY REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        display_name TEXT NOT NULL DEFAULT '',
        pronouns TEXT NOT NULL DEFAULT '',
        custom_status TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        name_font TEXT NOT NULL DEFAULT 'sans',
        name_effect TEXT NOT NULL DEFAULT 'solid',
        name_color TEXT,
        name_color_end TEXT,
        theme_primary TEXT NOT NULL DEFAULT '#1d1d1d',
        theme_accent TEXT NOT NULL DEFAULT '#121212',
        theme_angle INTEGER NOT NULL DEFAULT 135,
        avatar_media_id TEXT,
        banner_media_id TEXT,
        nameplate_id TEXT,
        avatar_decoration_id TEXT,
        profile_effect_id TEXT,
        profile_frame_id TEXT,
        updated_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS profile_media (
        id TEXT PRIMARY KEY,
        discord_id TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('avatar', 'banner')),
        content_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        s3_key TEXT,
        created_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS profile_media_owner ON profile_media (discord_id, kind);";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProfileView {
    pub user_id: String,
    pub discord_id: String,
    pub username: String,
    pub display_name: String,
    pub discord_avatar_url: String,
    pub avatar_url: String,
    pub custom_avatar: bool,
    pub banner_url: Option<String>,
    pub pronouns: String,
    pub custom_status: String,
    pub bio: String,
    pub name_font: String,
    pub name_effect: String,
    pub name_color: Option<String>,
    pub name_color_end: Option<String>,
    pub theme_primary: String,
    pub theme_accent: String,
    pub theme_angle: i64,
    pub nameplate_id: Option<String>,
    pub avatar_decoration_id: Option<String>,
    pub profile_effect_id: Option<String>,
    pub profile_frame_id: Option<String>,
    pub created_ms: i64,
    pub updated_ms: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileUpdateRequest {
    pub display_name: Option<String>,
    pub pronouns: Option<String>,
    pub custom_status: Option<String>,
    pub bio: Option<String>,
    pub name_font: Option<String>,
    pub name_effect: Option<String>,
    /// `Some("")` pour effacer la couleur personnalisée.
    pub name_color: Option<String>,
    /// `Some("")` pour effacer la seconde couleur du dégradé du nom.
    pub name_color_end: Option<String>,
    pub theme_primary: Option<String>,
    pub theme_accent: Option<String>,
    pub theme_angle: Option<i64>,
    /// `Some("")` pour retirer l'asset.
    pub nameplate_id: Option<String>,
    pub avatar_decoration_id: Option<String>,
    pub profile_effect_id: Option<String>,
    pub profile_frame_id: Option<String>,
}

pub(crate) async fn current_discord_user(relay: &Relay, device_id: &str) -> ApiResult<String> {
    let cache_key = format!("dev_discord:{device_id}");
    if let Some(cache) = &relay.cache {
        if let Some(cached) = cache.get_string(&cache_key).await {
            return if cached.is_empty() {
                Err(ApiError::new(StatusCode::FORBIDDEN, "connectez-vous d'abord avec Discord"))
            } else {
                Ok(cached)
            };
        }
    }
    let user = relay
        .db
        .query_opt(
            "SELECT discord_id FROM discord_account_devices WHERE device = ?1",
            &[DbVal::from(device_id)],
        )
        .await?
        .map(|r| r.text(0));
    if let Some(cache) = &relay.cache {
        cache
            .set_string(&cache_key, user.as_deref().unwrap_or(""), Duration::from_secs(60))
            .await;
    }
    user.ok_or_else(|| ApiError::new(StatusCode::FORBIDDEN, "connectez-vous d'abord avec Discord"))
}

pub(crate) async fn invalidate_profile(relay: &Relay, discord_id: &str) {
    let cached_friends = if let Some(cache) = &relay.cache {
        cache
            .del_many(&[
                format!("profile:{discord_id}"),
                format!("user_basic:{discord_id}"),
            ])
            .await;
        cache
            .get_json::<Vec<String>>(&format!("friends_ids:{discord_id}"))
            .await
    } else {
        None
    };
    relay.notify_social(discord_id).await;
    let friend_ids = match cached_friends {
        Some(ids) => ids,
        None => relay
            .db
            .query_all(
                "SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END
                 FROM user_friends
                 WHERE (user_a = ?1 OR user_b = ?1) AND status = 'accepted'",
                &[DbVal::from(discord_id)],
            )
            .await
            .map(|rows| rows.into_iter().map(|r| r.text(0)).collect())
            .unwrap_or_default(),
    };
    for fid in friend_ids {
        relay.notify_social(&fid).await;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedMediaMeta {
    content_type: String,
    s3_key: Option<String>,
    cdn_url: Option<String>,
}

fn valid_hex_color(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit())
    {
        Some(trimmed.to_ascii_lowercase())
    } else {
        None
    }
}

/// Ajoute les colonnes récentes si `discord_profiles` existait déjà dans une base SQLite plus ancienne.
pub fn migrate(db: &rusqlite::Connection) -> rusqlite::Result<()> {
    let existing: Vec<String> = {
        let mut stmt = db.prepare("PRAGMA table_info(discord_profiles)")?;
        let cols = stmt
            .query_map([], |r| r.get::<_, String>(1))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        cols
    };
    let adds = [
        ("name_effect", "ALTER TABLE discord_profiles ADD COLUMN name_effect TEXT NOT NULL DEFAULT 'solid'"),
        ("name_color_end", "ALTER TABLE discord_profiles ADD COLUMN name_color_end TEXT"),
        ("theme_angle", "ALTER TABLE discord_profiles ADD COLUMN theme_angle INTEGER NOT NULL DEFAULT 135"),
    ];
    for (col, sql) in adds {
        if !existing.iter().any(|c| c == col) {
            db.execute(sql, [])?;
        }
    }
    Ok(())
}

fn valid_name_font(raw: &str) -> Option<&'static str> {
    match raw.trim() {
        "sans" => Some("sans"),
        "tempo" => Some("tempo"),
        "sakura" => Some("sakura"),
        "jellybean" => Some("jellybean"),
        "modern" => Some("modern"),
        "medieval" => Some("medieval"),
        "8bit" => Some("8bit"),
        "vampyre" => Some("vampyre"),
        "monkeybars" => Some("monkeybars"),
        "mainframe" => Some("mainframe"),
        "headbang" => Some("headbang"),
        "journal" => Some("journal"),
        // Anciens identifiants conservés pour compatibilité
        "serif" => Some("tempo"),
        "mono" => Some("mainframe"),
        "display" => Some("modern"),
        _ => None,
    }
}

fn valid_name_effect(raw: &str) -> Option<&'static str> {
    match raw.trim() {
        "solid" => Some("solid"),
        "gradient" => Some("gradient"),
        "neon" => Some("neon"),
        "toon" => Some("toon"),
        "pop" => Some("pop"),
        "gummy" => Some("gummy"),
        "prism" => Some("prism"),
        _ => None,
    }
}

fn clean_asset_id(raw: &str) -> ApiResult<Option<String>> {
    let s = raw.trim();
    if s.is_empty() {
        return Ok(None);
    }
    if s.len() > MAX_ASSET_ID
        || !s
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(ApiError::bad("identifiant d'élément de profil invalide"));
    }
    Ok(Some(s.to_string()))
}

pub(crate) fn detect_image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Some("image/jpeg")
    } else if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

pub(crate) fn ext_for_content_type(content_type: &str) -> &'static str {
    match content_type {
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "png",
    }
}

fn valid_kind(raw: &str) -> ApiResult<&'static str> {
    match raw {
        "avatar" => Ok("avatar"),
        "banner" => Ok("banner"),
        _ => Err(ApiError::bad("type de média invalide (avatar ou banner attendu)")),
    }
}

pub(crate) fn local_media_path(relay: &Relay, id: &str) -> std::path::PathBuf {
    relay.blobs.join(format!("profile-{id}"))
}

async fn resolve_media_url(relay: &Relay, media_id: Option<&str>) -> ApiResult<Option<String>> {
    let Some(id) = media_id.filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let cdn_url = relay
        .db
        .query_opt(
            "SELECT cdn_url FROM profile_media WHERE id = ?1",
            &[DbVal::from(id)],
        )
        .await?
        .and_then(|r| r.opt_text(0))
        .filter(|s| !s.trim().is_empty());
    Ok(Some(cdn_url.unwrap_or_else(|| format!("/v1/profile/media/{id}"))))
}

async fn ensure_profile_row(relay: &Relay, discord_id: &str) -> ApiResult<()> {
    let sql = if relay.db.is_postgres() {
        "INSERT INTO discord_profiles (discord_id, updated_ms) VALUES (?1, ?2) ON CONFLICT (discord_id) DO NOTHING"
    } else {
        "INSERT OR IGNORE INTO discord_profiles (discord_id, updated_ms) VALUES (?1, ?2)"
    };
    relay
        .db
        .execute(sql, &[DbVal::from(discord_id), DbVal::from(now_ms())])
        .await?;
    Ok(())
}

async fn load_profile(relay: &Relay, discord_id: &str) -> ApiResult<ServerProfileView> {
    let cache_key = format!("profile:{discord_id}");
    if let Some(cache) = &relay.cache {
        if let Some(view) = cache.get_json::<ServerProfileView>(&cache_key).await {
            return Ok(view);
        }
    }
    let row = relay
        .db
        .query_opt(
            "SELECT
                 a.discord_id, COALESCE(a.user_id, ''), a.username, a.display_name, a.avatar_url, a.created,
                 p.display_name, p.pronouns, p.custom_status, p.bio,
                 p.name_font, p.name_effect, p.name_color, p.name_color_end,
                 p.theme_primary, p.theme_accent, p.theme_angle,
                 p.avatar_media_id, p.banner_media_id,
                 p.nameplate_id, p.avatar_decoration_id, p.profile_effect_id, p.profile_frame_id,
                 p.updated_ms
             FROM discord_accounts a
             LEFT JOIN discord_profiles p ON p.discord_id = a.discord_id
             WHERE a.discord_id = ?1",
            &[DbVal::from(discord_id)],
        )
        .await?;
    let Some(r) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "compte introuvable"));
    };
    let discord_id = r.text(0);
    let user_id = r.text(1);
    let username = r.text(2);
    let acc_display = r.text(3);
    let discord_avatar = r.text(4);
    let created_ms = r.int(5);
    let prof_display = r.opt_text(6);
    let pronouns = r.opt_text(7);
    let custom_status = r.opt_text(8);
    let bio = r.opt_text(9);
    let name_font = r.opt_text(10);
    let name_effect = r.opt_text(11);
    let name_color = r.opt_text(12);
    let name_color_end = r.opt_text(13);
    let theme_primary = r.opt_text(14);
    let theme_accent = r.opt_text(15);
    let theme_angle = r.opt_int(16);
    let avatar_media_id = r.opt_text(17);
    let banner_media_id = r.opt_text(18);
    let nameplate_id = r.opt_text(19);
    let avatar_decoration_id = r.opt_text(20);
    let profile_effect_id = r.opt_text(21);
    let profile_frame_id = r.opt_text(22);
    let updated_ms = r.opt_int(23);

    let display_name = prof_display
        .filter(|s| !s.trim().is_empty())
        .or_else(|| (!acc_display.trim().is_empty()).then_some(acc_display))
        .unwrap_or_else(|| username.clone());
    let discord_avatar = crate::discord::sanitize_public_avatar_url(&discord_avatar);
    let custom_avatar = avatar_media_id.as_deref().is_some_and(|s| !s.is_empty());
    let avatar_url = if let Some(url) = resolve_media_url(relay, avatar_media_id.as_deref()).await? {
        url
    } else {
        discord_avatar.clone()
    };
    let banner_url = resolve_media_url(relay, banner_media_id.as_deref()).await?;

    let view = ServerProfileView {
        user_id,
        discord_id,
        username,
        display_name,
        discord_avatar_url: discord_avatar,
        avatar_url,
        custom_avatar,
        banner_url,
        pronouns: pronouns.unwrap_or_default(),
        custom_status: custom_status.unwrap_or_default(),
        bio: bio.unwrap_or_default(),
        name_font: name_font.unwrap_or_else(|| "sans".to_string()),
        name_effect: name_effect.unwrap_or_else(|| "solid".to_string()),
        name_color: name_color.filter(|s| !s.trim().is_empty()),
        name_color_end: name_color_end.filter(|s| !s.trim().is_empty()),
        theme_primary: theme_primary.unwrap_or_else(|| "#1d1d1d".to_string()),
        theme_accent: theme_accent.unwrap_or_else(|| "#121212".to_string()),
        theme_angle: theme_angle.unwrap_or(135).clamp(0, 360),
        nameplate_id: nameplate_id.filter(|s| !s.trim().is_empty()),
        avatar_decoration_id: avatar_decoration_id.filter(|s| !s.trim().is_empty()),
        profile_effect_id: profile_effect_id.filter(|s| !s.trim().is_empty()),
        profile_frame_id: profile_frame_id.filter(|s| !s.trim().is_empty()),
        created_ms,
        updated_ms: updated_ms.unwrap_or(created_ms),
    };
    if let Some(cache) = &relay.cache {
        cache.set_json(&cache_key, &view, Duration::from_secs(300)).await;
    }
    Ok(view)
}

async fn remove_media_rows(relay: &Relay, discord_id: &str, kind: &str) -> ApiResult<()> {
    let rows = relay
        .db
        .query_all(
            "SELECT id, s3_key, cdn_url FROM profile_media WHERE discord_id = ?1 AND kind = ?2",
            &[DbVal::from(discord_id), DbVal::from(kind)],
        )
        .await?;
    relay
        .db
        .execute(
            "DELETE FROM profile_media WHERE discord_id = ?1 AND kind = ?2",
            &[DbVal::from(discord_id), DbVal::from(kind)],
        )
        .await?;
    let mut cache_keys = Vec::with_capacity(rows.len() * 2);
    for r in rows {
        let id = r.text(0);
        let s3_key = r.opt_text(1);
        let cdn_url = r.opt_text(2).filter(|s| !s.is_empty());
        cache_keys.push(format!("media_meta:{id}"));
        cache_keys.push(format!("media_bytes:{id}"));
        if let Some(key) = s3_key {
            if cdn_url.is_some() {
                if let Some(assets_s3) = &relay.assets_s3 {
                    let _ = assets_s3.delete_object(&key).await;
                }
            } else if let Some(s3) = &relay.s3 {
                let _ = s3.delete_object(&key).await;
            }
        }
        let _ = std::fs::remove_file(local_media_path(relay, &id));
    }
    if let Some(cache) = &relay.cache {
        cache.del_many(&cache_keys).await;
    }
    Ok(())
}

// ------------------------------------------------------------------ routes

pub async fn get_me(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
) -> ApiResult<Json<ServerProfileView>> {
    let device_id = relay.device_async(&headers).await?;
    let discord_id = current_discord_user(&relay, &device_id).await?;
    Ok(Json(load_profile(&relay, &discord_id).await?))
}

pub async fn get_user(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> ApiResult<Json<ServerProfileView>> {
    relay.device_async(&headers).await?;
    let ref_key = format!("user_ref:{raw_id}");
    let discord_id = if let Some(cache) = &relay.cache {
        if let Some(cached) = cache.get_string(&ref_key).await {
            if cached.is_empty() {
                return Err(ApiError::new(StatusCode::NOT_FOUND, "compte introuvable"));
            }
            cached
        } else {
            let found = relay
                .db
                .query_opt(
                    "SELECT discord_id FROM discord_accounts WHERE discord_id = ?1 OR user_id = ?1 LIMIT 1",
                    &[DbVal::from(raw_id.as_str())],
                )
                .await?
                .map(|r| r.text(0));
            cache
                .set_string(&ref_key, found.as_deref().unwrap_or(""), Duration::from_secs(300))
                .await;
            found.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "compte introuvable"))?
        }
    } else {
        relay
            .db
            .query_opt(
                "SELECT discord_id FROM discord_accounts WHERE discord_id = ?1 OR user_id = ?1 LIMIT 1",
                &[DbVal::from(raw_id.as_str())],
            )
            .await?
            .map(|r| r.text(0))
            .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "compte introuvable"))?
    };
    Ok(Json(load_profile(&relay, &discord_id).await?))
}

pub async fn update_me(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Json(req): Json<ProfileUpdateRequest>,
) -> ApiResult<Json<ServerProfileView>> {
    let device_id = relay.device_async(&headers).await?;
    let discord_id = current_discord_user(&relay, &device_id).await?;
    ensure_profile_row(&relay, &discord_id).await?;
    let mut current = load_profile(&relay, &discord_id).await?;

    if let Some(name) = req.display_name {
        let trimmed = name.trim();
        if trimmed.chars().count() > MAX_DISPLAY_NAME {
            return Err(ApiError::bad(format!(
                "nom d'affichage : {MAX_DISPLAY_NAME} caractères au plus"
            )));
        }
        current.display_name = trimmed.to_string();
    }
    if let Some(pronouns) = req.pronouns {
        let trimmed = pronouns.trim();
        if trimmed.chars().count() > MAX_PRONOUNS {
            return Err(ApiError::bad(format!(
                "pronoms : {MAX_PRONOUNS} caractères au plus"
            )));
        }
        current.pronouns = trimmed.to_string();
    }
    if let Some(status) = req.custom_status {
        let trimmed = status.trim();
        if trimmed.chars().count() > MAX_CUSTOM_STATUS {
            return Err(ApiError::bad(format!(
                "statut personnalisé : {MAX_CUSTOM_STATUS} caractères au plus"
            )));
        }
        current.custom_status = trimmed.to_string();
    }
    if let Some(bio) = req.bio {
        let trimmed = bio.trim();
        if trimmed.chars().count() > MAX_BIO {
            return Err(ApiError::bad(format!(
                "bio : {MAX_BIO} caractères au plus"
            )));
        }
        current.bio = trimmed.to_string();
    }
    if let Some(font) = req.name_font {
        current.name_font = valid_name_font(&font)
            .ok_or_else(|| ApiError::bad("police de pseudonyme invalide"))?
            .to_string();
    }
    if let Some(effect) = req.name_effect {
        current.name_effect = valid_name_effect(&effect)
            .ok_or_else(|| ApiError::bad("effet de pseudonyme invalide"))?
            .to_string();
    }
    if let Some(color) = req.name_color {
        current.name_color = if color.trim().is_empty() {
            None
        } else {
            Some(
                valid_hex_color(&color)
                    .ok_or_else(|| ApiError::bad("couleur de nom invalide (#RRGGBB attendu)"))?,
            )
        };
    }
    if let Some(color) = req.name_color_end {
        current.name_color_end = if color.trim().is_empty() {
            None
        } else {
            Some(
                valid_hex_color(&color)
                    .ok_or_else(|| ApiError::bad("seconde couleur de nom invalide (#RRGGBB attendu)"))?,
            )
        };
    }
    if let Some(primary) = req.theme_primary {
        current.theme_primary = valid_hex_color(&primary)
            .ok_or_else(|| ApiError::bad("couleur principale invalide (#RRGGBB attendu)"))?;
    }
    if let Some(accent) = req.theme_accent {
        current.theme_accent = valid_hex_color(&accent)
            .ok_or_else(|| ApiError::bad("couleur secondaire invalide (#RRGGBB attendu)"))?;
    }
    if let Some(angle) = req.theme_angle {
        current.theme_angle = angle.clamp(0, 360);
    }
    if let Some(id) = req.nameplate_id {
        current.nameplate_id = clean_asset_id(&id)?;
    }
    if let Some(id) = req.avatar_decoration_id {
        current.avatar_decoration_id = clean_asset_id(&id)?;
    }
    if let Some(id) = req.profile_effect_id {
        current.profile_effect_id = clean_asset_id(&id)?;
    }
    if let Some(id) = req.profile_frame_id {
        current.profile_frame_id = clean_asset_id(&id)?;
    }

    let now = now_ms();
    relay
        .db
        .execute(
            "UPDATE discord_profiles SET
                 display_name = ?2,
                 pronouns = ?3,
                 custom_status = ?4,
                 bio = ?5,
                 name_font = ?6,
                 name_effect = ?7,
                 name_color = ?8,
                 name_color_end = ?9,
                 theme_primary = ?10,
                 theme_accent = ?11,
                 theme_angle = ?12,
                 nameplate_id = ?13,
                 avatar_decoration_id = ?14,
                 profile_effect_id = ?15,
                 profile_frame_id = ?16,
                 updated_ms = ?17
             WHERE discord_id = ?1",
            &[
                DbVal::from(discord_id.as_str()),
                DbVal::from(current.display_name.as_str()),
                DbVal::from(current.pronouns.as_str()),
                DbVal::from(current.custom_status.as_str()),
                DbVal::from(current.bio.as_str()),
                DbVal::from(current.name_font.as_str()),
                DbVal::from(current.name_effect.as_str()),
                DbVal::from(current.name_color.clone()),
                DbVal::from(current.name_color_end.clone()),
                DbVal::from(current.theme_primary.as_str()),
                DbVal::from(current.theme_accent.as_str()),
                DbVal::from(current.theme_angle),
                DbVal::from(current.nameplate_id.clone()),
                DbVal::from(current.avatar_decoration_id.clone()),
                DbVal::from(current.profile_effect_id.clone()),
                DbVal::from(current.profile_frame_id.clone()),
                DbVal::from(now),
            ],
        )
        .await?;
    if !current.display_name.trim().is_empty() {
        relay
            .db
            .execute(
                "UPDATE discord_accounts SET display_name = ?2 WHERE discord_id = ?1",
                &[DbVal::from(discord_id.as_str()), DbVal::from(current.display_name.as_str())],
            )
            .await?;
    }
    invalidate_profile(&relay, &discord_id).await;
    Ok(Json(load_profile(&relay, &discord_id).await?))
}

pub async fn upload_media(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Path(raw_kind): Path<String>,
    body: Bytes,
) -> ApiResult<Json<ServerProfileView>> {
    let device_id = relay.device_async(&headers).await?;
    let discord_id = current_discord_user(&relay, &device_id).await?;
    let kind = valid_kind(&raw_kind)?;
    if body.is_empty() {
        return Err(ApiError::bad("image vide"));
    }
    if body.len() > MAX_PROFILE_MEDIA_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "image trop lourde (6 Mo au plus)",
        ));
    }
    let content_type = detect_image_type(&body)
        .ok_or_else(|| ApiError::bad("format d'image non reconnu (PNG, JPEG, GIF ou WebP)"))?;
    let ext = ext_for_content_type(content_type);
    let owner_key = relay
        .db
        .query_opt(
            "SELECT COALESCE(user_id, '') FROM discord_accounts WHERE discord_id = ?1",
            &[DbVal::from(discord_id.as_str())],
        )
        .await?
        .and_then(|r| r.opt_text(0))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| discord_id.clone());
    let id = random_hex(16);
    let now = now_ms();
    let (s3_key, cdn_url) = if let (Some(assets_s3), Some(base)) =
        (&relay.assets_s3, relay.assets_public_url.as_deref())
    {
        let key = format!("profiles/{owner_key}/{kind}-{id}.{ext}");
        assets_s3
            .put_object_cached(
                &key,
                body.to_vec(),
                content_type,
                Some("public, max-age=31536000, immutable"),
            )
            .await
            .map_err(ApiError::internal)?;
        (Some(key.clone()), Some(format!("{base}/{key}")))
    } else if let Some(s3) = &relay.s3 {
        let key = format!("profiles/{owner_key}/{kind}-{id}.{ext}");
        s3.put_object_cached(
            &key,
            body.to_vec(),
            content_type,
            Some("public, max-age=31536000, immutable"),
        )
        .await
        .map_err(ApiError::internal)?;
        (Some(key), None)
    } else {
        tokio::fs::create_dir_all(&relay.blobs).await?;
        tokio::fs::write(local_media_path(&relay, &id), &body).await?;
        (None, None)
    };

    ensure_profile_row(&relay, &discord_id).await?;
    remove_media_rows(&relay, &discord_id, kind).await?;
    let sf = crate::snowflake::next_id_string();
    relay
        .db
        .execute(
            "INSERT INTO profile_media (id, discord_id, kind, content_type, size, s3_key, cdn_url, created_ms, snowflake_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            &[
                DbVal::from(id.as_str()),
                DbVal::from(discord_id.as_str()),
                DbVal::from(kind),
                DbVal::from(content_type),
                DbVal::from(body.len() as i64),
                DbVal::from(s3_key),
                DbVal::from(cdn_url),
                DbVal::from(now),
                DbVal::from(sf.as_str()),
            ],
        )
        .await?;
    let column = if kind == "avatar" {
        "avatar_media_id"
    } else {
        "banner_media_id"
    };
    relay
        .db
        .execute(
            &format!("UPDATE discord_profiles SET {column} = ?2, updated_ms = ?3 WHERE discord_id = ?1"),
            &[DbVal::from(discord_id.as_str()), DbVal::from(id.as_str()), DbVal::from(now)],
        )
        .await?;
    invalidate_profile(&relay, &discord_id).await;
    Ok(Json(load_profile(&relay, &discord_id).await?))
}

pub async fn delete_media(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Path(raw_kind): Path<String>,
) -> ApiResult<Json<ServerProfileView>> {
    let device_id = relay.device_async(&headers).await?;
    let discord_id = current_discord_user(&relay, &device_id).await?;
    let kind = valid_kind(&raw_kind)?;
    ensure_profile_row(&relay, &discord_id).await?;
    remove_media_rows(&relay, &discord_id, kind).await?;
    let column = if kind == "avatar" {
        "avatar_media_id"
    } else {
        "banner_media_id"
    };
    relay
        .db
        .execute(
            &format!("UPDATE discord_profiles SET {column} = NULL, updated_ms = ?2 WHERE discord_id = ?1"),
            &[DbVal::from(discord_id.as_str()), DbVal::from(now_ms())],
        )
        .await?;
    invalidate_profile(&relay, &discord_id).await;
    Ok(Json(load_profile(&relay, &discord_id).await?))
}

pub async fn get_media(
    State(relay): State<Arc<Relay>>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    if !valid_blob_id(&id) {
        return Err(ApiError::bad("identifiant de média invalide"));
    }
    let meta_key = format!("media_meta:{id}");
    let meta = if let Some(cached) = match &relay.cache {
        Some(c) => c.get_json::<CachedMediaMeta>(&meta_key).await,
        None => None,
    } {
        cached
    } else {
        let row = relay
            .db
            .query_opt(
                "SELECT content_type, s3_key, cdn_url FROM profile_media WHERE id = ?1",
                &[DbVal::from(id.as_str())],
            )
            .await?;
        let r = row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "média introuvable"))?;
        let fetched = CachedMediaMeta {
            content_type: r.text(0),
            s3_key: r.opt_text(1),
            cdn_url: r.opt_text(2),
        };
        if let Some(cache) = &relay.cache {
            cache.set_json(&meta_key, &fetched, Duration::from_secs(3600)).await;
        }
        fetched
    };
    let CachedMediaMeta { content_type, s3_key, cdn_url } = meta;
    if let Some(url) = cdn_url.filter(|s| !s.trim().is_empty()) {
        return Ok(Redirect::temporary(&url).into_response());
    }
    let bytes_key = format!("media_bytes:{id}");
    let bytes = if let Some(cached) = match &relay.cache {
        Some(c) => c.get_bytes(&bytes_key).await,
        None => None,
    } {
        cached
    } else {
        let fetched = if let (Some(s3), Some(key)) = (&relay.s3, s3_key) {
            s3.get_object_bytes(&key).await.map_err(ApiError::internal)?
        } else {
            tokio::fs::read(local_media_path(&relay, &id)).await?
        };
        if fetched.len() <= MAX_CACHED_MEDIA_BYTES {
            if let Some(cache) = &relay.cache {
                cache.set_bytes(&bytes_key, &fetched, Duration::from_secs(3600)).await;
            }
        }
        fetched
    };
    Ok((
        [
            (header::CONTENT_TYPE, content_type),
            (
                header::CACHE_CONTROL,
                "public, max-age=31536000, immutable".to_string(),
            ),
            (header::CONTENT_SECURITY_POLICY, "sandbox".to_string()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
        ],
        bytes,
    )
        .into_response())
}

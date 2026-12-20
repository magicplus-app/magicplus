//! Authentification OAuth2 Discord pour MagicPlus.
//!
//! - `GET /` et `GET /login` : page web de connexion Discord hébergée sur le serveur Dokploy.
//! - `GET /v1/auth/discord/login` : flux navigateur direct (redirige vers Discord OAuth2).
//! - `POST /v1/auth/discord/start` (session d'appareil) : crée un `state` et renvoie l'URL Discord.
//! - `GET /v1/auth/discord/callback` (redirection navigateur) : échange `code` contre un jeton,
//!   lit `/users/@me`, lie l'appareil au compte Discord et renvoie une page HTML de confirmation.
//! - `GET /v1/auth/discord/status?state=...` (session d'appareil) : permet à l'app de récupérer le
//!   résultat dès que l'utilisateur a validé dans son navigateur.
//! - `POST /v1/auth/discord/logout` (session d'appareil) : délie l'appareil du compte Discord.

use crate::{cache::OAuthClaim, db::DbVal, now_ms, random_hex, ApiError, ApiResult, Relay};
use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse, Redirect, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

pub const DEFAULT_REDIRECT_URI: &str = "https://magicplus-service.iptron.xyz/v1/auth/discord/callback";
const FLOW_TTL: Duration = Duration::from_secs(600);

pub const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS discord_accounts (
        discord_id TEXT PRIMARY KEY,
        user_id TEXT UNIQUE,
        username TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_url TEXT NOT NULL,
        created INTEGER NOT NULL,
        last_login INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS discord_account_devices (
        device TEXT PRIMARY KEY,
        discord_id TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        linked_at INTEGER NOT NULL
    );";

#[derive(Debug, Clone)]
pub struct DiscordConfig {
    pub client_id: String,
    pub client_secret: String,
    pub redirect_uri: String,
}

impl DiscordConfig {
    pub fn from_env() -> Option<Self> {
        let client_id = std::env::var("DISCORD_CLIENT_ID").ok()?.trim().to_string();
        let client_secret = std::env::var("DISCORD_CLIENT_SECRET").ok()?.trim().to_string();
        if client_id.is_empty() || client_secret.is_empty() {
            return None;
        }
        let redirect_uri = std::env::var("DISCORD_REDIRECT_URI")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| DEFAULT_REDIRECT_URI.to_string());
        Some(Self { client_id, client_secret, redirect_uri })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordDeviceDetail {
    pub id: String,
    pub public_key: String,
    pub name: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordUserInfo {
    pub user_id: String,
    pub discord_id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: String,
    pub devices: Vec<String>,
    pub device_details: Vec<DiscordDeviceDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredDiscordFlow {
    device_id: String,
    state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    account: Option<DiscordUserInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Debug, Clone)]
pub enum FlowState {
    Pending,
    Processing,
    Ready(DiscordUserInfo),
    Error(String),
}

#[derive(Debug, Clone)]
pub struct DiscordFlow {
    pub device_id: String,
    pub expires: Instant,
    pub state: FlowState,
}

fn urlencode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

const HTML_CSP: &str =
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

pub(crate) fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn sanitize_oauth_error(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect::<String>()
        .trim()
        .to_string()
}

fn html_response(markup: String) -> Response {
    let mut resp = Html(markup).into_response();
    let headers = resp.headers_mut();
    headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(HTML_CSP));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    resp
}

fn html_page(title: &str, body_html: &str, ok: bool) -> Response {
    let accent = if ok { "#57F287" } else { "#ED4245" };
    let safe_title = escape_html(title);
    html_response(format!(
        r#"<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{safe_title} - MagicPlus</title>
<style>
body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1e1f22;color:#f2f3f5;font-family:system-ui,-apple-system,Segoe UI,sans-serif}}
.card{{max-width:420px;padding:32px;border-radius:14px;background:#2b2d31;border:1px solid #3f4147;text-align:center}}
.dot{{width:44px;height:44px;border-radius:50%;background:{accent}22;border:2px solid {accent};color:{accent};font-size:22px;display:inline-flex;align-items:center;justify-content:center;margin-bottom:16px}}
h1{{margin:0 0 10px;font-size:20px}}
p{{margin:0;color:#b5bac1;font-size:14px;line-height:1.5}}
</style></head>
<body><div class="card"><div class="dot">{icon}</div><h1>{safe_title}</h1><p>{body_html}</p></div></body></html>"#,
        icon = if ok { "✓" } else { "!" }
    ))
}

async fn devices_for(relay: &Relay, discord_id: &str) -> (Vec<String>, Vec<DiscordDeviceDetail>) {
    let rows = relay
        .db
        .query_all(
            "SELECT d.id, d.public_key, d.name, d.platform
             FROM discord_account_devices dad
             JOIN devices d ON d.id = dad.device
             WHERE dad.discord_id = ?1
             ORDER BY dad.linked_at",
            &[DbVal::from(discord_id)],
        )
        .await
        .unwrap_or_default();
    let details: Vec<DiscordDeviceDetail> = rows
        .into_iter()
        .map(|r| DiscordDeviceDetail {
            id: r.text(0),
            public_key: r.text(1),
            name: r.text(2),
            platform: r.text(3),
        })
        .collect();
    let ids = details.iter().map(|d| d.id.clone()).collect();
    (ids, details)
}

async fn create_flow_url(relay: &Relay, cfg: &DiscordConfig, device_id: String) -> ApiResult<(String, String)> {
    let state_token = random_hex(24);
    if let Some(cache) = &relay.cache {
        let stored = StoredDiscordFlow {
            device_id,
            state: "pending".to_string(),
            account: None,
            error: None,
        };
        cache.set_json(&format!("oauth:{state_token}"), &stored, FLOW_TTL).await;
    } else {
        let mut flows = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner());
        let now = Instant::now();
        flows.retain(|_, f| f.expires > now);
        if flows.len() > 10_000 {
            return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "trop de connexions en cours, réessayez plus tard"));
        }
        flows.insert(
            state_token.clone(),
            DiscordFlow { device_id, expires: now + FLOW_TTL, state: FlowState::Pending },
        );
    }
    let url = format!(
        "https://discord.com/oauth2/authorize?client_id={}&response_type=code&redirect_uri={}&scope=identify&state={}",
        urlencode(&cfg.client_id),
        urlencode(&cfg.redirect_uri),
        urlencode(&state_token),
    );
    Ok((url, state_token))
}

pub async fn home(State(relay): State<Arc<Relay>>) -> Response {
    let configured = relay.config.discord.is_some();
    let action = if configured {
        r#"<a class="btn" href="/v1/auth/discord/login">Se connecter avec Discord</a>"#
    } else {
        r#"<p class="warn">Variables <code>DISCORD_CLIENT_ID</code> et <code>DISCORD_CLIENT_SECRET</code> non définies sur le serveur.</p>"#
    };
    html_response(format!(
        r#"<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MagicPlus</title>
<style>
body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1e1f22;color:#f2f3f5;font-family:system-ui,-apple-system,Segoe UI,sans-serif}}
.card{{max-width:420px;width:90%;padding:36px;border-radius:16px;background:#2b2d31;border:1px solid #3f4147;text-align:center}}
h1{{margin:0 0 8px;font-size:24px}}
p{{margin:0 0 24px;color:#b5bac1;font-size:14px;line-height:1.5}}
.btn{{display:inline-block;width:100%;box-sizing:border-box;padding:13px 18px;border-radius:8px;background:#5865F2;color:#fff;font-weight:600;text-decoration:none;font-size:14px}}
.btn:hover{{background:#4752C4}}
.warn{{color:#f0b232;margin:0}}
code{{background:#1e1f22;padding:2px 6px;border-radius:4px;font-size:12px}}
</style></head>
<body><div class="card"><h1>MagicPlus</h1><p>Connexion sécurisée via Discord. Vos messages et médias restent chiffrés de bout en bout sur vos appareils.</p>{action}</div></body></html>"#
    ))
}

pub async fn web_login(State(relay): State<Arc<Relay>>, headers: HeaderMap) -> Response {
    if relay
        .check_rate_limit_async(&crate::rate_limit_ip_key("oauth_web", &headers), 20, Duration::from_secs(60))
        .await
        .is_err()
    {
        return html_page("Trop de requêtes", "Veuillez patienter une minute avant de réessayer.", false);
    }
    let Some(cfg) = relay.config.discord.as_ref() else {
        return html_page(
            "OAuth Discord non configuré",
            "Ajoutez DISCORD_CLIENT_ID et DISCORD_CLIENT_SECRET dans les variables d'environnement du service sur Dokploy.",
            false,
        );
    };
    match create_flow_url(&relay, cfg, "web".to_string()).await {
        Ok((url, _)) => Redirect::temporary(&url).into_response(),
        Err(_) => html_page("Service occupé", "Trop de connexions en cours. Réessayez dans un instant.", false),
    }
}

pub async fn start(State(relay): State<Arc<Relay>>, headers: HeaderMap) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    relay.check_rate_limit_async(&format!("oauth_start_dev:{device_id}"), 10, Duration::from_secs(60)).await?;
    relay.check_rate_limit_async(&crate::rate_limit_ip_key("oauth_start_ip", &headers), 20, Duration::from_secs(60)).await?;
    let cfg = relay
        .config
        .discord
        .as_ref()
        .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "OAuth Discord non configuré sur le serveur"))?;
    let (url, state_token) = create_flow_url(&relay, cfg, device_id).await?;
    Ok(Json(serde_json::json!({ "url": url, "state": state_token })))
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
}

#[derive(Deserialize)]
struct DiscordMe {
    id: String,
    username: String,
    global_name: Option<String>,
    avatar: Option<String>,
}

pub async fn callback(State(relay): State<Arc<Relay>>, Query(query): Query<CallbackQuery>) -> Response {
    let Some(state_token) = query.state.as_deref() else {
        return html_page("Paramètre manquant", "La réponse de Discord est incomplète. Relancez la connexion depuis MagicPlus.", false);
    };
    // Consommation atomique du `state` : empêche tout rejeu ou course sur le callback OAuth.
    let (device_id, in_redis) = if let Some(cache) = &relay.cache {
        match cache.claim_oauth_flow(state_token).await {
            Some(OAuthClaim::Web) => ("web".to_string(), true),
            Some(OAuthClaim::Device(dev)) => (dev, true),
            Some(OAuthClaim::InvalidOrUsed) => {
                return html_page("Session invalide", "Cette demande de connexion a déjà été utilisée ou a expiré. Relancez depuis MagicPlus.", false);
            }
            None => {
                let mut flows = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner());
                let now = Instant::now();
                match flows.get_mut(state_token) {
                    Some(flow) if flow.expires > now && matches!(flow.state, FlowState::Pending) => {
                        let dev = flow.device_id.clone();
                        if dev == "web" {
                            flows.remove(state_token);
                        } else {
                            flow.state = FlowState::Processing;
                        }
                        (dev, false)
                    }
                    Some(flow) if flow.expires <= now => {
                        flows.remove(state_token);
                        return html_page("Session expirée", "Cette demande de connexion a expiré. Relancez la connexion depuis MagicPlus.", false);
                    }
                    _ => {
                        return html_page("Session invalide", "Cette demande de connexion a déjà été utilisée ou a expiré. Relancez depuis MagicPlus.", false);
                    }
                }
            }
        }
    } else {
        let mut flows = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner());
        let now = Instant::now();
        match flows.get_mut(state_token) {
            Some(flow) if flow.expires > now && matches!(flow.state, FlowState::Pending) => {
                let dev = flow.device_id.clone();
                if dev == "web" {
                    flows.remove(state_token);
                } else {
                    flow.state = FlowState::Processing;
                }
                (dev, false)
            }
            Some(flow) if flow.expires <= now => {
                flows.remove(state_token);
                return html_page("Session expirée", "Cette demande de connexion a expiré. Relancez la connexion depuis MagicPlus.", false);
            }
            _ => {
                return html_page("Session invalide", "Cette demande de connexion a déjà été utilisée ou a expiré. Relancez depuis MagicPlus.", false);
            }
        }
    };
    let flow_key = format!("oauth:{state_token}");
    if let Some(err) = query.error {
        let clean_err = sanitize_oauth_error(&err);
        if device_id != "web" {
            let msg = format!("Discord a refusé l'autorisation ({clean_err})");
            if in_redis {
                if let Some(cache) = &relay.cache {
                    cache
                        .set_json(
                            &flow_key,
                            &StoredDiscordFlow {
                                device_id: device_id.clone(),
                                state: "error".to_string(),
                                account: None,
                                error: Some(msg),
                            },
                            Duration::from_secs(300),
                        )
                        .await;
                }
            } else if let Some(flow) = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).get_mut(state_token) {
                flow.state = FlowState::Error(msg);
            }
        }
        return html_page("Connexion annulée", "Vous avez annulé la connexion Discord. Vous pouvez fermer cet onglet.", false);
    }
    let Some(code) = query.code else {
        if device_id != "web" {
            if in_redis {
                if let Some(cache) = &relay.cache {
                    cache.del(&flow_key).await;
                }
            } else {
                relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).remove(state_token);
            }
        }
        return html_page("Code manquant", "Aucun code d'autorisation reçu. Relancez depuis MagicPlus.", false);
    };
    let Some(cfg) = relay.config.discord.clone() else {
        if device_id != "web" {
            if in_redis {
                if let Some(cache) = &relay.cache {
                    cache.del(&flow_key).await;
                }
            } else {
                relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).remove(state_token);
            }
        }
        return html_page("Serveur non configuré", "OAuth Discord n'est pas configuré sur le serveur.", false);
    };

    let result: anyhow::Result<DiscordUserInfo> = (|| async {
        let client = reqwest::Client::builder().timeout(Duration::from_secs(20)).build()?;
        let form = format!(
            "client_id={}&client_secret={}&grant_type=authorization_code&code={}&redirect_uri={}",
            urlencode(&cfg.client_id),
            urlencode(&cfg.client_secret),
            urlencode(&code),
            urlencode(&cfg.redirect_uri),
        );
        let token_resp = client
            .post("https://discord.com/api/oauth2/token")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(form)
            .send()
            .await?;
        if !token_resp.status().is_success() {
            let status = token_resp.status();
            let text = token_resp.text().await.unwrap_or_default();
            anyhow::bail!("échange de jeton Discord refusé ({status}) : {text}");
        }
        let token: TokenResponse = token_resp.json().await?;
        let me_resp = client
            .get("https://discord.com/api/users/@me")
            .bearer_auth(&token.access_token)
            .send()
            .await?;
        if !me_resp.status().is_success() {
            let status = me_resp.status();
            anyhow::bail!("lecture du profil Discord échouée ({status})");
        }
        let me: DiscordMe = me_resp.json().await?;
        let display_name = me.global_name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| me.username.clone());
        let existing_row = relay
            .db
            .query_opt(
                "SELECT COALESCE(user_id, ''), avatar_url FROM discord_accounts WHERE discord_id = ?1",
                &[DbVal::from(me.id.as_str())],
            )
            .await?;
        let (existing_user_id, existing_avatar_url) = match existing_row {
            Some(r) => (r.opt_text(0).filter(|s| !s.is_empty()), r.text(1)),
            None => (None, String::new()),
        };
        let stable_user_id = existing_user_id.unwrap_or_else(crate::snowflake::next_id_string);
        let avatar_url = match me.avatar.as_deref().filter(|h| !h.trim().is_empty()) {
            Some(hash) => {
                let sanitized_existing = sanitize_public_avatar_url(&existing_avatar_url);
                let on_public_cdn = match relay.assets_public_url.as_deref() {
                    Some(base) => sanitized_existing.starts_with(base),
                    None => true,
                };
                let already_mirrored = !sanitized_existing.is_empty()
                    && on_public_cdn
                    && (sanitized_existing.contains(&format!("/{hash}."))
                        || sanitized_existing.contains(&format!("/{hash}-")));
                if already_mirrored {
                    sanitized_existing
                } else {
                    match store_discord_avatar(&relay, &me.id, &stable_user_id, hash).await {
                        Ok(url) => url,
                        Err(err) => {
                            tracing::warn!("Impossible de copier l'avatar Discord vers notre CDN : {err}");
                            sanitized_existing
                        }
                    }
                }
            }
            None => String::new(),
        };
        let now = now_ms();
        relay
            .db
            .execute(
                "INSERT INTO discord_accounts (discord_id, user_id, username, display_name, avatar_url, created, last_login)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
                 ON CONFLICT(discord_id) DO UPDATE SET
                     user_id = COALESCE(NULLIF(discord_accounts.user_id, ''), excluded.user_id),
                     username = excluded.username,
                     display_name = excluded.display_name,
                     avatar_url = excluded.avatar_url,
                     last_login = excluded.last_login",
                &[
                    DbVal::from(me.id.as_str()),
                    DbVal::from(stable_user_id.as_str()),
                    DbVal::from(me.username.as_str()),
                    DbVal::from(display_name.as_str()),
                    DbVal::from(avatar_url.as_str()),
                    DbVal::from(now),
                ],
            )
            .await?;
        let user_id = stable_user_id;
        if device_id != "web" {
            relay
                .db
                .execute(
                    "INSERT INTO discord_account_devices (device, discord_id, linked_at)
                     VALUES (?1, ?2, ?3)
                     ON CONFLICT(device) DO UPDATE SET discord_id = excluded.discord_id, linked_at = excluded.linked_at",
                    &[
                        DbVal::from(device_id.as_str()),
                        DbVal::from(me.id.as_str()),
                        DbVal::from(now),
                    ],
                )
                .await?;
        }
        if let Some(cache) = &relay.cache {
            let mut keys = vec![
                format!("profile:{}", me.id),
                format!("user_basic:{}", me.id),
                format!("user_devices:{}", me.id),
            ];
            if device_id != "web" {
                keys.push(format!("dev_discord:{device_id}"));
            }
            cache.del_many(&keys).await;
        }
        relay.notify_social(&me.id).await;
        let (devices, device_details) = devices_for(&relay, &me.id).await;
        Ok(DiscordUserInfo {
            user_id,
            discord_id: me.id,
            username: me.username,
            display_name,
            avatar_url,
            devices,
            device_details,
        })
    })()
    .await;

    match result {
        Ok(info) => {
            let safe_name = escape_html(&info.display_name);
            if device_id != "web" {
                if in_redis {
                    if let Some(cache) = &relay.cache {
                        cache
                            .set_json(
                                &flow_key,
                                &StoredDiscordFlow {
                                    device_id: device_id.clone(),
                                    state: "ready".to_string(),
                                    account: Some(info),
                                    error: None,
                                },
                                Duration::from_secs(300),
                            )
                            .await;
                    }
                } else if let Some(flow) = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).get_mut(state_token) {
                    flow.state = FlowState::Ready(info);
                }
            }
            html_page(
                "Connexion réussie !",
                &format!("Bienvenue <strong>{safe_name}</strong>. Vous pouvez fermer cet onglet et retourner sur MagicPlus."),
                true,
            )
        }
        Err(error) => {
            tracing::warn!("OAuth Discord échoué : {error}");
            if device_id != "web" {
                if in_redis {
                    if let Some(cache) = &relay.cache {
                        cache
                            .set_json(
                                &flow_key,
                                &StoredDiscordFlow {
                                    device_id: device_id.clone(),
                                    state: "error".to_string(),
                                    account: None,
                                    error: Some("Échec de l'authentification Discord".to_string()),
                                },
                                Duration::from_secs(300),
                            )
                            .await;
                    }
                } else if let Some(flow) = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).get_mut(state_token) {
                    flow.state = FlowState::Error("Échec de l'authentification Discord".to_string());
                }
            }
            html_page("Erreur de connexion", "Impossible de finaliser la connexion Discord. Réessayez depuis MagicPlus.", false)
        }
    }
}

#[derive(Deserialize)]
pub struct StatusQuery {
    state: String,
}

pub async fn status(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Query(query): Query<StatusQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    if let Some(cache) = &relay.cache {
        let key = format!("oauth:{}", query.state);
        if let Some(flow) = cache.get_json::<StoredDiscordFlow>(&key).await {
            if flow.device_id != device_id {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "session OAuth d'un autre appareil"));
            }
            return match flow.state.as_str() {
                "pending" | "processing" => Ok(Json(serde_json::json!({ "status": "pending" }))),
                "ready" => {
                    cache.del(&key).await;
                    Ok(Json(serde_json::json!({ "status": "ready", "account": flow.account })))
                }
                "error" => {
                    cache.del(&key).await;
                    Ok(Json(serde_json::json!({ "status": "error", "error": flow.error.unwrap_or_default() })))
                }
                _ => Ok(Json(serde_json::json!({ "status": "pending" }))),
            };
        }
    }
    let mut flows = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner());
    let Some(flow) = flows.get(&query.state) else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "session OAuth inconnue ou expirée"));
    };
    if flow.device_id != device_id {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "session OAuth d'un autre appareil"));
    }
    if flow.expires <= Instant::now() {
        flows.remove(&query.state);
        return Err(ApiError::new(StatusCode::GONE, "session OAuth expirée"));
    }
    match flow.state.clone() {
        FlowState::Pending | FlowState::Processing => Ok(Json(serde_json::json!({ "status": "pending" }))),
        FlowState::Ready(info) => {
            flows.remove(&query.state);
            Ok(Json(serde_json::json!({ "status": "ready", "account": info })))
        }
        FlowState::Error(message) => {
            flows.remove(&query.state);
            Ok(Json(serde_json::json!({ "status": "error", "error": message })))
        }
    }
}

pub async fn me(State(relay): State<Arc<Relay>>, headers: HeaderMap) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    let row = relay
        .db
        .query_opt(
            "SELECT a.discord_id, COALESCE(a.user_id, ''), a.username, a.display_name, a.avatar_url
             FROM discord_account_devices d
             JOIN discord_accounts a ON a.discord_id = d.discord_id
             WHERE d.device = ?1",
            &[DbVal::from(device_id.as_str())],
        )
        .await?;
    let Some(r) = row else {
        return Ok(Json(serde_json::json!({ "linked": false })));
    };
    let (discord_id, user_id, username, display_name, avatar_url) =
        (r.text(0), r.text(1), r.text(2), r.text(3), sanitize_public_avatar_url(&r.text(4)));
    let (devices, device_details) = devices_for(&relay, &discord_id).await;
    Ok(Json(serde_json::json!({
        "linked": true,
        "account": DiscordUserInfo { user_id, discord_id, username, display_name, avatar_url, devices, device_details }
    })))
}

pub async fn logout(State(relay): State<Arc<Relay>>, headers: HeaderMap) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    let old_discord = relay
        .db
        .query_opt(
            "SELECT discord_id FROM discord_account_devices WHERE device = ?1",
            &[DbVal::from(device_id.as_str())],
        )
        .await?
        .map(|r| r.text(0));
    relay
        .db
        .execute("DELETE FROM discord_account_devices WHERE device = ?1", &[DbVal::from(device_id.as_str())])
        .await?;
    if let Some(cache) = &relay.cache {
        let mut keys = vec![format!("dev_discord:{device_id}")];
        if let Some(did) = &old_discord {
            keys.push(format!("user_devices:{did}"));
        }
        cache.del_many(&keys).await;
    }
    if let Some(did) = &old_discord {
        relay.notify_social(did).await;
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// Empêche toute URL tierce (ex. ancien avatar `cdn.discordapp.com` non encore migré) d'être exposée aux clients.
pub(crate) fn sanitize_public_avatar_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("https://cdn.discordapp.com/")
        || lower.starts_with("http://cdn.discordapp.com/")
        || lower.starts_with("https://media.discordapp.net/")
        || lower.starts_with("http://media.discordapp.net/")
    {
        return String::new();
    }
    trimmed.to_string()
}

fn extract_discord_avatar_hash(url: &str) -> Option<String> {
    let without_query = url.split('?').next().unwrap_or(url);
    let idx = without_query.find("/avatars/")?;
    let tail = &without_query[idx + "/avatars/".len()..];
    let (_uid, file) = tail.split_once('/')?;
    let hash = file.split('.').next()?.trim();
    if hash.is_empty() || !hash.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return None;
    }
    Some(hash.to_string())
}

/// Télécharge l'avatar Discord côté serveur uniquement (qualité originale `size=1024`) et
/// l'héberge sur notre CDN S3 public (ou en repli sur `/v1/profile/media/{id}`).
pub(crate) async fn store_discord_avatar(
    relay: &Relay,
    discord_id: &str,
    user_id: &str,
    hash: &str,
) -> anyhow::Result<String> {
    let ext_hint = if hash.starts_with("a_") { "gif" } else { "png" };
    let source_url = format!("https://cdn.discordapp.com/avatars/{discord_id}/{hash}.{ext_hint}?size=1024");
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()?;
    let resp = client.get(&source_url).send().await?;
    if !resp.status().is_success() {
        anyhow::bail!("téléchargement avatar Discord refusé ({})", resp.status());
    }
    let bytes = resp.bytes().await?;
    if bytes.is_empty() {
        anyhow::bail!("avatar Discord vide");
    }
    if bytes.len() > crate::profile::MAX_PROFILE_MEDIA_BYTES {
        anyhow::bail!("avatar Discord trop lourd");
    }
    let content_type = crate::profile::detect_image_type(&bytes)
        .ok_or_else(|| anyhow::anyhow!("format d'avatar Discord non reconnu"))?;
    let ext = crate::profile::ext_for_content_type(content_type);
    let owner_key = if user_id.trim().is_empty() { discord_id } else { user_id };

    if let (Some(assets_s3), Some(base)) = (&relay.assets_s3, relay.assets_public_url.as_deref()) {
        let key = format!("avatars/discord/{owner_key}/{hash}.{ext}");
        assets_s3
            .put_object_cached(
                &key,
                bytes.to_vec(),
                content_type,
                Some("public, max-age=31536000, immutable"),
            )
            .await?;
        return Ok(format!("{base}/{key}"));
    }

    let id = crate::random_hex(16);
    let now = now_ms();
    let s3_key = if let Some(s3) = &relay.s3 {
        let key = format!("avatars/discord/{owner_key}/{hash}-{id}.{ext}");
        s3.put_object_cached(
            &key,
            bytes.to_vec(),
            content_type,
            Some("public, max-age=31536000, immutable"),
        )
        .await?;
        Some(key)
    } else {
        tokio::fs::create_dir_all(&relay.blobs).await?;
        tokio::fs::write(crate::profile::local_media_path(relay, &id), &bytes).await?;
        None
    };
    let sf = crate::snowflake::next_id_string();
    relay
        .db
        .execute(
            "INSERT INTO profile_media (id, discord_id, kind, content_type, size, s3_key, cdn_url, created_ms, snowflake_id)
             VALUES (?1, ?2, 'discord_avatar', ?3, ?4, ?5, NULL, ?6, ?7)",
            &[
                DbVal::from(id.as_str()),
                DbVal::from(discord_id),
                DbVal::from(content_type),
                DbVal::from(bytes.len() as i64),
                DbVal::from(s3_key),
                DbVal::from(now),
                DbVal::from(sf.as_str()),
            ],
        )
        .await?;
    Ok(format!("/v1/profile/media/{id}"))
}

/// Migre automatiquement en tâche de fond les anciens `avatar_url` Discord encore présents en base
/// vers notre CDN public (ou le stockage local du relais).
pub(crate) async fn backfill_discord_avatars(relay: Arc<Relay>) {
    let rows = match relay
        .db
        .query_all(
            "SELECT discord_id, COALESCE(user_id, ''), avatar_url
             FROM discord_accounts
             WHERE avatar_url LIKE 'https://cdn.discordapp.com/%'
                OR avatar_url LIKE 'http://cdn.discordapp.com/%'
                OR avatar_url LIKE 'https://media.discordapp.net/%'
                OR avatar_url LIKE 'http://media.discordapp.net/%'",
            &[],
        )
        .await
    {
        Ok(r) => r,
        Err(err) => {
            tracing::warn!("Lecture des anciens avatars Discord impossible : {err}");
            return;
        }
    };
    for r in rows {
        let (discord_id, user_id, old_url) = (r.text(0), r.text(1), r.text(2));
        let Some(hash) = extract_discord_avatar_hash(&old_url) else {
            let _ = relay
                .db
                .execute(
                    "UPDATE discord_accounts SET avatar_url = '' WHERE discord_id = ?1",
                    &[DbVal::from(discord_id.as_str())],
                )
                .await;
            continue;
        };
        match store_discord_avatar(&relay, &discord_id, &user_id, &hash).await {
            Ok(new_url) => {
                if let Err(err) = relay
                    .db
                    .execute(
                        "UPDATE discord_accounts SET avatar_url = ?2 WHERE discord_id = ?1",
                        &[DbVal::from(discord_id.as_str()), DbVal::from(new_url.as_str())],
                    )
                    .await
                {
                    tracing::warn!("Mise à jour avatar_url migré échouée ({discord_id}) : {err}");
                } else {
                    crate::profile::invalidate_profile(&relay, &discord_id).await;
                    tracing::info!("Avatar Discord migré vers notre CDN pour {discord_id} -> {new_url}");
                }
            }
            Err(err) => {
                tracing::warn!("Migration avatar Discord échouée ({discord_id}) : {err}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_discord_cdn_urls_and_keeps_own_cdn() {
        assert_eq!(sanitize_public_avatar_url(""), "");
        assert_eq!(
            sanitize_public_avatar_url("https://cdn.discordapp.com/avatars/123/abc.png?size=256"),
            ""
        );
        assert_eq!(
            sanitize_public_avatar_url("http://cdn.discordapp.com/avatars/123/abc.png"),
            ""
        );
        assert_eq!(
            sanitize_public_avatar_url("https://media.discordapp.net/avatars/123/a_xyz.gif"),
            ""
        );
        assert_eq!(
            sanitize_public_avatar_url("https://magicplus-assets.iptron.xyz/avatars/discord/123/abc.png"),
            "https://magicplus-assets.iptron.xyz/avatars/discord/123/abc.png"
        );
        assert_eq!(
            sanitize_public_avatar_url("/v1/profile/media/0123456789abcdef"),
            "/v1/profile/media/0123456789abcdef"
        );
    }

    #[test]
    fn extracts_discord_avatar_hash_safely() {
        assert_eq!(
            extract_discord_avatar_hash("https://cdn.discordapp.com/avatars/123456/a_98f7e.png?size=256"),
            Some("a_98f7e".to_string())
        );
        assert_eq!(
            extract_discord_avatar_hash("https://magicplus-assets.iptron.xyz/avatars/discord/123/abc.png"),
            None
        );
        assert_eq!(
            extract_discord_avatar_hash("https://cdn.discordapp.com/avatars/123/../evil.png"),
            None
        );
    }

    #[test]
    fn escapes_html_and_sanitizes_oauth_error() {
        assert_eq!(
            escape_html(r#"<script>alert("x" & 'y')</script>"#),
            "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;"
        );
        assert_eq!(sanitize_oauth_error("access_denied\r\n<x>"), "access_denied<x>");
        assert_eq!(sanitize_oauth_error(&"a".repeat(200)).len(), 80);
    }
}

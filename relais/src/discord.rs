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

use crate::{db::DbVal, now_ms, random_hex, ApiError, ApiResult, Relay};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordDeviceDetail {
    pub id: String,
    pub public_key: String,
    pub name: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordUserInfo {
    pub discord_id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: String,
    pub devices: Vec<String>,
    pub device_details: Vec<DiscordDeviceDetail>,
}

#[derive(Debug, Clone)]
pub enum FlowState {
    Pending,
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

fn html_page(title: &str, body: &str, ok: bool) -> Html<String> {
    let accent = if ok { "#57F287" } else { "#ED4245" };
    Html(format!(
        r#"<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} - MagicPlus</title>
<style>
body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1e1f22;color:#f2f3f5;font-family:system-ui,-apple-system,Segoe UI,sans-serif}}
.card{{max-width:420px;padding:32px;border-radius:14px;background:#2b2d31;border:1px solid #3f4147;text-align:center}}
.dot{{width:44px;height:44px;border-radius:50%;background:{accent}22;border:2px solid {accent};color:{accent};font-size:22px;display:inline-flex;align-items:center;justify-content:center;margin-bottom:16px}}
h1{{margin:0 0 10px;font-size:20px}}
p{{margin:0;color:#b5bac1;font-size:14px;line-height:1.5}}
</style></head>
<body><div class="card"><div class="dot">{icon}</div><h1>{title}</h1><p>{body}</p></div></body></html>"#,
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

fn create_flow_url(relay: &Relay, cfg: &DiscordConfig, device_id: String) -> (String, String) {
    let state_token = random_hex(24);
    {
        let mut flows = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner());
        let now = Instant::now();
        flows.retain(|_, f| f.expires > now);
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
    (url, state_token)
}

pub async fn home(State(relay): State<Arc<Relay>>) -> Html<String> {
    let configured = relay.config.discord.is_some();
    let action = if configured {
        r#"<a class="btn" href="/v1/auth/discord/login">Se connecter avec Discord</a>"#
    } else {
        r#"<p class="warn">Variables <code>DISCORD_CLIENT_ID</code> et <code>DISCORD_CLIENT_SECRET</code> non définies sur le serveur.</p>"#
    };
    Html(format!(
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

pub async fn web_login(State(relay): State<Arc<Relay>>) -> Response {
    let Some(cfg) = relay.config.discord.as_ref() else {
        return html_page(
            "OAuth Discord non configuré",
            "Ajoutez DISCORD_CLIENT_ID et DISCORD_CLIENT_SECRET dans les variables d'environnement du service sur Dokploy.",
            false,
        )
        .into_response();
    };
    let (url, _) = create_flow_url(&relay, cfg, "web".to_string());
    Redirect::temporary(&url).into_response()
}

pub async fn start(State(relay): State<Arc<Relay>>, headers: HeaderMap) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device(&headers)?;
    let cfg = relay
        .config
        .discord
        .as_ref()
        .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "OAuth Discord non configuré sur le serveur"))?;
    let (url, state_token) = create_flow_url(&relay, cfg, device_id);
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

pub async fn callback(State(relay): State<Arc<Relay>>, Query(query): Query<CallbackQuery>) -> Html<String> {
    let Some(state_token) = query.state.as_deref() else {
        return html_page("Paramètre manquant", "La réponse de Discord est incomplète. Relancez la connexion depuis MagicPlus.", false);
    };
    let device_id = {
        let flows = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner());
        match flows.get(state_token) {
            Some(flow) if flow.expires > Instant::now() => flow.device_id.clone(),
            _ => {
                return html_page("Session expirée", "Cette demande de connexion a expiré. Relancez la connexion depuis MagicPlus.", false);
            }
        }
    };
    if let Some(err) = query.error {
        if let Some(flow) = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).get_mut(state_token) {
            flow.state = FlowState::Error(format!("Discord a refusé l'autorisation ({err})"));
        }
        return html_page("Connexion annulée", "Vous avez annulé la connexion Discord. Vous pouvez fermer cet onglet.", false);
    }
    let Some(code) = query.code else {
        return html_page("Code manquant", "Aucun code d'autorisation reçu. Relancez depuis MagicPlus.", false);
    };
    let Some(cfg) = relay.config.discord.clone() else {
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
        let avatar_url = me
            .avatar
            .map(|h| format!("https://cdn.discordapp.com/avatars/{}/{h}.png?size=256", me.id))
            .unwrap_or_default();
        let now = now_ms();
        relay
            .db
            .execute(
                "INSERT INTO discord_accounts (discord_id, username, display_name, avatar_url, created, last_login)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5)
                 ON CONFLICT(discord_id) DO UPDATE SET
                     username = excluded.username,
                     display_name = excluded.display_name,
                     avatar_url = excluded.avatar_url,
                     last_login = excluded.last_login",
                &[
                    DbVal::from(me.id.as_str()),
                    DbVal::from(me.username.as_str()),
                    DbVal::from(display_name.as_str()),
                    DbVal::from(avatar_url.as_str()),
                    DbVal::from(now),
                ],
            )
            .await?;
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
        let (devices, device_details) = devices_for(&relay, &me.id).await;
        Ok(DiscordUserInfo { discord_id: me.id, username: me.username, display_name, avatar_url, devices, device_details })
    })()
    .await;

    match result {
        Ok(info) => {
            let name = info.display_name.clone();
            if device_id == "web" {
                relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).remove(state_token);
            } else if let Some(flow) = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).get_mut(state_token) {
                flow.state = FlowState::Ready(info);
            }
            html_page(
                "Connexion réussie !",
                &format!("Bienvenue <strong>{name}</strong>. Vous pouvez fermer cet onglet et retourner sur MagicPlus."),
                true,
            )
        }
        Err(error) => {
            tracing::warn!("OAuth Discord échoué : {error}");
            if device_id == "web" {
                relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).remove(state_token);
            } else if let Some(flow) = relay.discord_flows.lock().unwrap_or_else(|p| p.into_inner()).get_mut(state_token) {
                flow.state = FlowState::Error("Échec de l'authentification Discord".to_string());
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
    let device_id = relay.device(&headers)?;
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
        FlowState::Pending => Ok(Json(serde_json::json!({ "status": "pending" }))),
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
    let device_id = relay.device(&headers)?;
    let row = relay
        .db
        .query_opt(
            "SELECT a.discord_id, a.username, a.display_name, a.avatar_url
             FROM discord_account_devices d
             JOIN discord_accounts a ON a.discord_id = d.discord_id
             WHERE d.device = ?1",
            &[DbVal::from(device_id.as_str())],
        )
        .await?;
    let Some(r) = row else {
        return Ok(Json(serde_json::json!({ "linked": false })));
    };
    let (discord_id, username, display_name, avatar_url) = (r.text(0), r.text(1), r.text(2), r.text(3));
    let (devices, device_details) = devices_for(&relay, &discord_id).await;
    Ok(Json(serde_json::json!({
        "linked": true,
        "account": DiscordUserInfo { discord_id, username, display_name, avatar_url, devices, device_details }
    })))
}

pub async fn logout(State(relay): State<Arc<Relay>>, headers: HeaderMap) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device(&headers)?;
    relay
        .db
        .execute("DELETE FROM discord_account_devices WHERE device = ?1", &[DbVal::from(device_id.as_str())])
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

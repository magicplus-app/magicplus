//! Réseau social (amis, recherche d'utilisateurs) et découverte automatique des points de
//! terminaison locaux (accélération LAN) pour les comptes Discord MagicPlus.
//!
//! - Seuls les appareils d'un même compte ou de comptes **amis acceptés** voient leurs adresses
//!   locales candidates (`ips`, `tcpPort`, `discoveryPort`) et un indicateur `sameNetwork`
//!   calculé côté serveur à partir de l'adresse publique vue par le relais.
//! - Aucun contenu chiffré n'est lu ni exposé : le serveur coordonne seulement les relations et
//!   les indices réseau nécessaires à l'accélération directe chiffrée (Noise).

use crate::{db::DbVal, now_ms, profile::current_discord_user, ApiError, ApiResult, Relay};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    net::Ipv4Addr,
    sync::Arc,
    time::{Duration, Instant},
};

const ONLINE_MS: i64 = 90_000;
const MAX_IPS_PER_DEVICE: usize = 16;

pub const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS device_endpoints (
        device TEXT PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
        ips_json TEXT NOT NULL DEFAULT '[]',
        tcp_port INTEGER NOT NULL DEFAULT 0,
        discovery_port INTEGER NOT NULL DEFAULT 0,
        public_ip TEXT NOT NULL DEFAULT '',
        network_sig TEXT NOT NULL DEFAULT '',
        updated_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS user_friends (
        user_a TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        user_b TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        requested_by TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
        updated_ms INTEGER NOT NULL,
        PRIMARY KEY (user_a, user_b)
    );
    CREATE INDEX IF NOT EXISTS user_friends_b ON user_friends (user_b, status);";

fn canonical_pair(a: &str, b: &str) -> (String, String) {
    if a <= b {
        (a.to_string(), b.to_string())
    } else {
        (b.to_string(), a.to_string())
    }
}

fn client_public_ip(headers: &HeaderMap) -> String {
    crate::request_ip(headers)
}

fn valid_lan_ips(ips: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for raw in ips {
        if out.len() >= MAX_IPS_PER_DEVICE {
            break;
        }
        let Ok(ip) = raw.trim().parse::<Ipv4Addr>() else { continue };
        if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || ip.is_broadcast() {
            continue;
        }
        let s = ip.to_string();
        if !out.contains(&s) {
            out.push(s);
        }
    }
    out
}

fn clean_friend_target(input: &str) -> &str {
    let trimmed = input.trim();
    trimmed.strip_prefix('@').unwrap_or(trimmed)
}

fn valid_friend_id(s: &str) -> bool {
    (5..=24).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

fn valid_friend_username(s: &str) -> bool {
    (3..=32).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
        && !s.starts_with('.')
        && !s.ends_with('.')
}

fn is_valid_friend_target(s: &str) -> bool {
    valid_friend_id(s) || valid_friend_username(s)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedDeviceEndpoint {
    id: String,
    public_key: String,
    name: String,
    platform: String,
    ips: Vec<String>,
    tcp_port: u16,
    discovery_port: u16,
    public_ip: String,
    active_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedUserBasic {
    user_id: String,
    username: String,
    display_name: String,
    avatar_url: String,
}

async fn load_user_basic(relay: &Relay, user_id: &str) -> ApiResult<Option<CachedUserBasic>> {
    let key = format!("user_basic:{user_id}");
    if let Some(cache) = &relay.cache {
        if let Some(cached) = cache.get_json::<CachedUserBasic>(&key).await {
            return Ok(Some(cached));
        }
    }
    let row = relay
        .db
        .query_opt(
            "SELECT COALESCE(user_id, ''), username, display_name, avatar_url FROM discord_accounts WHERE discord_id = ?1",
            &[DbVal::from(user_id)],
        )
        .await?;
    let Some(r) = row else { return Ok(None) };
    let basic = CachedUserBasic {
        user_id: r.text(0),
        username: r.text(1),
        display_name: r.text(2),
        avatar_url: crate::discord::sanitize_public_avatar_url(&r.text(3)),
    };
    if let Some(cache) = &relay.cache {
        cache.set_json(&key, &basic, Duration::from_secs(300)).await;
    }
    Ok(Some(basic))
}

async fn invalidate_friends_ids(relay: &Relay, a: &str, b: &str) {
    if let Some(cache) = &relay.cache {
        cache
            .del_many(&[format!("friends_ids:{a}"), format!("friends_ids:{b}")])
            .await;
    }
}

async fn relation_between(relay: &Relay, me: &str, other: &str) -> ApiResult<&'static str> {
    if me == other {
        return Ok("self");
    }
    let (a, b) = canonical_pair(me, other);
    let row = relay
        .db
        .query_opt(
            "SELECT status, requested_by FROM user_friends WHERE user_a = ?1 AND user_b = ?2",
            &[DbVal::from(a.as_str()), DbVal::from(b.as_str())],
        )
        .await?;
    Ok(match row {
        Some(r) if r.text(0) == "accepted" => "friend",
        Some(r) if r.text(1) == me => "sent",
        Some(_) => "received",
        None => "none",
    })
}

async fn device_public_ip(relay: &Relay, device_id: &str) -> String {
    let key = format!("dev_ip:{device_id}");
    if let Some(cache) = &relay.cache {
        if let Some(ip) = cache.get_string(&key).await {
            return ip;
        }
    }
    let ip = relay
        .db
        .query_opt(
            "SELECT public_ip FROM device_endpoints WHERE device = ?1",
            &[DbVal::from(device_id)],
        )
        .await
        .ok()
        .flatten()
        .map(|r| r.text(0))
        .unwrap_or_default();
    if let Some(cache) = &relay.cache {
        cache.set_string(&key, &ip, Duration::from_secs(60)).await;
    }
    ip
}

// ------------------------------------------------------------------ types JSON

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceEndpointView {
    pub id: String,
    pub public_key: String,
    pub name: String,
    pub platform: String,
    pub owner_id: String,
    pub owner_name: String,
    pub ips: Vec<String>,
    pub tcp_port: u16,
    pub discovery_port: u16,
    pub same_network: bool,
    pub online: bool,
    pub updated_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendUserView {
    pub id: String,
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: String,
    pub online: bool,
    pub relation: &'static str,
    pub devices: Vec<DeviceEndpointView>,
}

async fn load_devices_for_user(
    relay: &Relay,
    user_id: &str,
    owner_name: &str,
    caller_device: &str,
    caller_public_ip: &str,
    now: i64,
) -> ApiResult<Vec<DeviceEndpointView>> {
    let key = format!("user_devices:{user_id}");
    let cached_list = if let Some(cache) = &relay.cache {
        cache.get_json::<Vec<CachedDeviceEndpoint>>(&key).await
    } else {
        None
    };
    let raw_devices = match cached_list {
        Some(list) => list,
        None => {
            let rows = relay
                .db
                .query_all(
                    "SELECT d.id, d.public_key, d.name, d.platform, d.last_seen,
                            COALESCE(e.ips_json, '[]'), COALESCE(e.tcp_port, 0), COALESCE(e.discovery_port, 0),
                            COALESCE(e.public_ip, ''), COALESCE(e.updated_ms, 0)
                     FROM discord_account_devices dad
                     JOIN devices d ON d.id = dad.device
                     LEFT JOIN device_endpoints e ON e.device = d.id
                     WHERE dad.discord_id = ?1
                     ORDER BY dad.linked_at",
                    &[DbVal::from(user_id)],
                )
                .await?;
            let mut list = Vec::with_capacity(rows.len());
            for r in rows {
                let ips_json = r.text(5);
                let ips: Vec<String> = serde_json::from_str(&ips_json).unwrap_or_default();
                let active_ms = r.int(9).max(r.int(4));
                list.push(CachedDeviceEndpoint {
                    id: r.text(0),
                    public_key: r.text(1),
                    name: r.text(2),
                    platform: r.text(3),
                    ips,
                    tcp_port: r.int(6).clamp(0, u16::MAX as i64) as u16,
                    discovery_port: r.int(7).clamp(0, u16::MAX as i64) as u16,
                    public_ip: r.text(8),
                    active_ms,
                });
            }
            if let Some(cache) = &relay.cache {
                cache.set_json(&key, &list, Duration::from_secs(30)).await;
            }
            list
        }
    };
    let mut out = Vec::new();
    for d in raw_devices {
        if d.id == caller_device {
            continue;
        }
        let online = now.saturating_sub(d.active_ms) < ONLINE_MS;
        let same_network = !caller_public_ip.is_empty() && caller_public_ip == d.public_ip && online;
        out.push(DeviceEndpointView {
            id: d.id,
            public_key: d.public_key,
            name: d.name,
            platform: d.platform,
            owner_id: user_id.to_string(),
            owner_name: owner_name.to_string(),
            ips: d.ips,
            tcp_port: d.tcp_port,
            discovery_port: d.discovery_port,
            same_network,
            online,
            updated_ms: d.active_ms,
        });
    }
    Ok(out)
}

async fn load_user_view(
    relay: &Relay,
    user_id: &str,
    caller_device: &str,
    caller_public_ip: &str,
    relation: &'static str,
    include_endpoints: bool,
    now: i64,
) -> ApiResult<Option<FriendUserView>> {
    let Some(basic) = load_user_basic(relay, user_id).await? else {
        return Ok(None);
    };
    let mut devices =
        load_devices_for_user(relay, user_id, &basic.display_name, caller_device, caller_public_ip, now).await?;
    let online = devices.iter().any(|d| d.online);
    if !include_endpoints {
        for d in &mut devices {
            d.ips.clear();
            d.same_network = false;
        }
    }
    Ok(Some(FriendUserView {
        id: user_id.to_string(),
        user_id: basic.user_id,
        username: basic.username,
        display_name: basic.display_name,
        avatar_url: basic.avatar_url,
        online,
        relation,
        devices,
    }))
}

// ------------------------------------------------------------------ routes réseau (accélération LAN auto)

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointReport {
    #[serde(default)]
    name: String,
    #[serde(default)]
    platform: String,
    #[serde(default)]
    ips: Vec<String>,
    #[serde(default)]
    tcp_port: u16,
    #[serde(default)]
    discovery_port: u16,
    #[serde(default)]
    network_sig: String,
}

/// Enregistre les adresses locales actuelles de l'appareil (appelé au démarrage, à chaque
/// changement de réseau et périodiquement).
pub async fn update_endpoints(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Json(report): Json<EndpointReport>,
) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    let now = now_ms();
    let ips = valid_lan_ips(&report.ips);
    let ips_json = serde_json::to_string(&ips).unwrap_or_else(|_| "[]".to_string());
    let public_ip = client_public_ip(&headers);
    let name: String = report.name.chars().filter(|c| !c.is_control()).take(60).collect();
    let platform: String = report.platform.chars().filter(|c| !c.is_control()).take(32).collect();
    let network_sig: String = report.network_sig.chars().take(256).collect();
    let ep_sig = format!(
        "{ips_json}|{}|{}|{public_ip}|{name}|{platform}|{network_sig}",
        report.tcp_port, report.discovery_port
    );
    let ep_sig_key = format!("ep_sig:{device_id}");
    // Évite des écritures PostgreSQL répétées si l'appareil renvoie les mêmes infos réseau < 25 s.
    if let Some(cache) = &relay.cache {
        if cache.get_string(&ep_sig_key).await.as_deref() == Some(ep_sig.as_str()) {
            return Ok(Json(serde_json::json!({ "ok": true, "publicIp": public_ip, "acceptedIps": ips.len() })));
        }
    }
    relay
        .db
        .execute(
            "UPDATE devices SET last_seen = ?2, name = CASE WHEN ?3 != '' THEN ?3 ELSE name END,
             platform = CASE WHEN ?4 != '' THEN ?4 ELSE platform END
             WHERE id = ?1",
            &[
                DbVal::from(device_id.as_str()),
                DbVal::from(now),
                DbVal::from(name.as_str()),
                DbVal::from(platform.as_str()),
            ],
        )
        .await?;
    relay
        .db
        .execute(
            "INSERT INTO device_endpoints (device, ips_json, tcp_port, discovery_port, public_ip, network_sig, updated_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(device) DO UPDATE SET
                 ips_json = excluded.ips_json,
                 tcp_port = excluded.tcp_port,
                 discovery_port = excluded.discovery_port,
                 public_ip = excluded.public_ip,
                 network_sig = excluded.network_sig,
                 updated_ms = excluded.updated_ms",
            &[
                DbVal::from(device_id.as_str()),
                DbVal::from(ips_json.as_str()),
                DbVal::from(report.tcp_port as i64),
                DbVal::from(report.discovery_port as i64),
                DbVal::from(public_ip.as_str()),
                DbVal::from(network_sig.as_str()),
                DbVal::from(now),
            ],
        )
        .await?;
    if let Some(cache) = &relay.cache {
        cache.set_string(&ep_sig_key, &ep_sig, Duration::from_secs(25)).await;
        cache.set_string(&format!("dev_ip:{device_id}"), &public_ip, Duration::from_secs(60)).await;
        if let Ok(owner) = current_discord_user(&relay, &device_id).await {
            cache.del(&format!("user_devices:{owner}")).await;
        }
    }
    Ok(Json(serde_json::json!({ "ok": true, "publicIp": public_ip, "acceptedIps": ips.len() })))
}

/// Liste des appareils autorisés (même compte + amis acceptés) et de leurs adresses locales
/// pour déclencher l'accélération LAN automatiquement, sans saisie manuelle d'IP.
pub async fn network_peers(State(relay): State<Arc<Relay>>, headers: HeaderMap) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    let my_user = current_discord_user(&relay, &device_id).await?;
    let caller_ip = {
        let ip = device_public_ip(&relay, &device_id).await;
        if ip.is_empty() { client_public_ip(&headers) } else { ip }
    };
    let now = now_ms();
    let friends_key = format!("friends_ids:{my_user}");
    let friend_ids = if let Some(cached) = match &relay.cache {
        Some(c) => c.get_json::<Vec<String>>(&friends_key).await,
        None => None,
    } {
        cached
    } else {
        let rows = relay
            .db
            .query_all(
                "SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END
                 FROM user_friends
                 WHERE (user_a = ?1 OR user_b = ?1) AND status = 'accepted'",
                &[DbVal::from(my_user.as_str())],
            )
            .await?;
        let ids: Vec<String> = rows.into_iter().map(|r| r.text(0)).collect();
        if let Some(cache) = &relay.cache {
            cache.set_json(&friends_key, &ids, Duration::from_secs(120)).await;
        }
        ids
    };
    let mut user_ids = HashSet::new();
    user_ids.insert(my_user.clone());
    for id in friend_ids {
        user_ids.insert(id);
    }
    let mut peers = Vec::new();
    for uid in user_ids {
        let Some(basic) = load_user_basic(&relay, &uid).await? else { continue };
        peers.extend(load_devices_for_user(&relay, &uid, &basic.display_name, &device_id, &caller_ip, now).await?);
    }
    Ok(Json(serde_json::json!({ "peers": peers, "publicIp": caller_ip })))
}

// ------------------------------------------------------------------ routes amis & recherche

#[derive(Deserialize)]
pub struct SearchQuery {
    q: Option<String>,
}

pub async fn search_users(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Query(query): Query<SearchQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    relay.check_rate_limit_async(&format!("users_search:{device_id}"), 30, Duration::from_secs(60)).await?;
    let me = current_discord_user(&relay, &device_id).await?;
    let raw = clean_friend_target(&query.q.unwrap_or_default()).to_string();
    if !is_valid_friend_target(&raw) {
        return Ok(Json(serde_json::json!({ "users": [] })));
    }
    let now = now_ms();
    let rows = relay
        .db
        .query_all(
            "SELECT discord_id FROM discord_accounts
             WHERE discord_id != ?1
               AND (user_id = ?2 OR discord_id = ?2 OR LOWER(username) = LOWER(?2))
             LIMIT 1",
            &[DbVal::from(me.as_str()), DbVal::from(raw.as_str())],
        )
        .await?;
    let ids: Vec<String> = rows.into_iter().map(|r| r.text(0)).collect();
    let mut users = Vec::new();
    for uid in ids {
        let rel = relation_between(&relay, &me, &uid).await?;
        if let Some(view) = load_user_view(&relay, &uid, &device_id, "", rel, false, now).await? {
            users.push(view);
        }
    }
    Ok(Json(serde_json::json!({ "users": users })))
}

#[derive(Deserialize, Default)]
pub struct FriendsQuery {
    since: Option<u64>,
    #[serde(default)]
    wait: u64,
}

async fn build_friends_payload(
    relay: &Relay,
    me: &str,
    device_id: &str,
    headers: &HeaderMap,
    rev: u64,
) -> ApiResult<serde_json::Value> {
    let caller_ip = {
        let ip = device_public_ip(relay, device_id).await;
        if ip.is_empty() { client_public_ip(headers) } else { ip }
    };
    let now = now_ms();
    let rows = relay
        .db
        .query_all(
            "SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END, status, requested_by
             FROM user_friends
             WHERE user_a = ?1 OR user_b = ?1
             ORDER BY updated_ms DESC",
            &[DbVal::from(me)],
        )
        .await?;
    let mut friends = Vec::new();
    let mut incoming = Vec::new();
    let mut outgoing = Vec::new();
    for r in rows {
        let (other_id, status, requested_by) = (r.text(0), r.text(1), r.text(2));
        if status == "accepted" {
            if let Some(view) = load_user_view(relay, &other_id, device_id, &caller_ip, "friend", true, now).await? {
                friends.push(view);
            }
        } else if requested_by == me {
            if let Some(view) = load_user_view(relay, &other_id, device_id, "", "sent", false, now).await? {
                outgoing.push(view);
            }
        } else if let Some(view) = load_user_view(relay, &other_id, device_id, "", "received", false, now).await? {
            incoming.push(view);
        }
    }
    let my_name = load_user_basic(relay, me)
        .await?
        .map(|b| b.display_name)
        .unwrap_or_default();
    let my_devices = load_devices_for_user(relay, me, &my_name, device_id, &caller_ip, now).await?;
    Ok(serde_json::json!({
        "changed": true,
        "rev": rev,
        "friends": friends,
        "incoming": incoming,
        "outgoing": outgoing,
        "myDevices": my_devices,
    }))
}

pub async fn list_friends(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Query(query): Query<FriendsQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    let me = current_discord_user(&relay, &device_id).await?;
    if query.wait == 0 {
        let rev = relay.social_rev(&me).await;
        return Ok(Json(build_friends_payload(&relay, &me, &device_id, &headers, rev).await?));
    }
    let waiter = relay.social_waiter(&me);
    let deadline = Instant::now() + Duration::from_secs(query.wait.min(crate::LONG_POLL_MAX));
    loop {
        let notified = waiter.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        let current = relay.social_rev(&me).await;
        if query.since.is_none_or(|since| since != current) {
            return Ok(Json(build_friends_payload(&relay, &me, &device_id, &headers, current).await?));
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Ok(Json(serde_json::json!({
                "changed": false,
                "rev": current,
            })));
        }
        let _ = tokio::time::timeout(left, notified).await;
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendRequestBody {
    target: String,
}

pub async fn request_friend(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Json(body): Json<FriendRequestBody>,
) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    relay.check_rate_limit_async(&format!("friend_request:{device_id}"), 15, Duration::from_secs(60)).await?;
    let me = current_discord_user(&relay, &device_id).await?;
    let target_raw = clean_friend_target(&body.target);
    if target_raw.is_empty() {
        return Err(ApiError::bad("indiquez un nom d'utilisateur ou un identifiant exact"));
    }
    if !is_valid_friend_target(target_raw) {
        return Err(ApiError::bad(
            "format invalide : utilisez A-Z, 0-9, ., _, - (3 à 32 caractères) ou un identifiant numérique",
        ));
    }
    let target_id = relay
        .db
        .query_opt(
            "SELECT discord_id FROM discord_accounts
             WHERE user_id = ?1 OR discord_id = ?1 OR LOWER(username) = LOWER(?1)
             LIMIT 1",
            &[DbVal::from(target_raw)],
        )
        .await?
        .map(|r| r.text(0));
    let target_id = target_id.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, format!("aucun utilisateur « {target_raw} » trouvé")))?;
    if target_id == me {
        return Err(ApiError::bad("vous ne pouvez pas vous ajouter vous-même"));
    }
    let (a, b) = canonical_pair(&me, &target_id);
    let now = now_ms();
    let existing = relay
        .db
        .query_opt(
            "SELECT status, requested_by FROM user_friends WHERE user_a = ?1 AND user_b = ?2",
            &[DbVal::from(a.as_str()), DbVal::from(b.as_str())],
        )
        .await?;
    let status = match existing {
        Some(r) if r.text(0) == "accepted" => "accepted",
        Some(r) if r.text(1) != me => {
            relay
                .db
                .execute(
                    "UPDATE user_friends SET status = 'accepted', updated_ms = ?3 WHERE user_a = ?1 AND user_b = ?2",
                    &[DbVal::from(a.as_str()), DbVal::from(b.as_str()), DbVal::from(now)],
                )
                .await?;
            invalidate_friends_ids(&relay, &a, &b).await;
            relay.notify_social_pair(&a, &b).await;
            "accepted"
        }
        Some(_) => "pending",
        None => {
            relay
                .db
                .execute(
                    "INSERT INTO user_friends (user_a, user_b, requested_by, status, updated_ms)
                     VALUES (?1, ?2, ?3, 'pending', ?4)",
                    &[
                        DbVal::from(a.as_str()),
                        DbVal::from(b.as_str()),
                        DbVal::from(me.as_str()),
                        DbVal::from(now),
                    ],
                )
                .await?;
            relay.notify_social_pair(&a, &b).await;
            "pending"
        }
    };
    let caller_ip = device_public_ip(&relay, &device_id).await;
    let user = load_user_view(
        &relay,
        &target_id,
        &device_id,
        &caller_ip,
        if status == "accepted" { "friend" } else { "sent" },
        status == "accepted",
        now,
    )
    .await?;
    Ok(Json(serde_json::json!({ "status": status, "user": user })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendAnswerBody {
    user_id: String,
    accept: bool,
}

pub async fn answer_friend(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Json(body): Json<FriendAnswerBody>,
) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    let me = current_discord_user(&relay, &device_id).await?;
    let (a, b) = canonical_pair(&me, body.user_id.trim());
    let now = now_ms();
    let existing = relay
        .db
        .query_opt(
            "SELECT status, requested_by FROM user_friends WHERE user_a = ?1 AND user_b = ?2",
            &[DbVal::from(a.as_str()), DbVal::from(b.as_str())],
        )
        .await?;
    let Some(r) = existing else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "demande d'ami introuvable"));
    };
    let (status, requested_by) = (r.text(0), r.text(1));
    if !body.accept {
        relay
            .db
            .execute(
                "DELETE FROM user_friends WHERE user_a = ?1 AND user_b = ?2",
                &[DbVal::from(a.as_str()), DbVal::from(b.as_str())],
            )
            .await?;
        invalidate_friends_ids(&relay, &a, &b).await;
        relay.notify_social_pair(&a, &b).await;
        return Ok(Json(serde_json::json!({ "ok": true, "status": "declined" })));
    }
    if status == "pending" && requested_by == me {
        return Err(ApiError::bad("vous attendez la réponse de cet utilisateur"));
    }
    relay
        .db
        .execute(
            "UPDATE user_friends SET status = 'accepted', updated_ms = ?3 WHERE user_a = ?1 AND user_b = ?2",
            &[DbVal::from(a.as_str()), DbVal::from(b.as_str()), DbVal::from(now)],
        )
        .await?;
    invalidate_friends_ids(&relay, &a, &b).await;
    relay.notify_social_pair(&a, &b).await;
    Ok(Json(serde_json::json!({ "ok": true, "status": "accepted" })))
}

pub async fn remove_friend(
    State(relay): State<Arc<Relay>>,
    headers: HeaderMap,
    Path(user_id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let device_id = relay.device_async(&headers).await?;
    let me = current_discord_user(&relay, &device_id).await?;
    let (a, b) = canonical_pair(&me, user_id.trim());
    relay
        .db
        .execute(
            "DELETE FROM user_friends WHERE user_a = ?1 AND user_b = ?2",
            &[DbVal::from(a.as_str()), DbVal::from(b.as_str())],
        )
        .await?;
    invalidate_friends_ids(&relay, &a, &b).await;
    relay.notify_social_pair(&a, &b).await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_pair_is_order_independent() {
        assert_eq!(canonical_pair("b", "a"), ("a".to_string(), "b".to_string()));
        assert_eq!(canonical_pair("a", "b"), ("a".to_string(), "b".to_string()));
    }

    #[test]
    fn filters_invalid_lan_ips() {
        let ips = vec![
            "127.0.0.1".into(),
            "0.0.0.0".into(),
            "192.168.1.42".into(),
            "192.168.1.42".into(),
            "100.94.51.84".into(),
            "not-an-ip".into(),
        ];
        assert_eq!(valid_lan_ips(&ips), vec!["192.168.1.42", "100.94.51.84"]);
    }
}

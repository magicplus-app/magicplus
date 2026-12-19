use chrono::{DateTime, Local};
use magicplus_core::{
    util::format_size, AttachmentKind, ConversationKind, Engine, FirewallState, GroupNotifications,
    MessageStatus, Presence, SocialUserView, TransferState,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::State;

// ------------------------------------------------------------------ DTOs (alignés sur ui-react/src/lib/types.ts)

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayDto {
    url: Option<String>,
    connected: bool,
    error: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountDto {
    username: String,
    display_name: String,
    avatar_url: Option<String>,
    is_discord: bool,
    devices: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerDto {
    id: String,
    name: String,
    device_name: String,
    alias: String,
    pseudo: String,
    platform: String,
    fingerprint: String,
    trusted: bool,
    online: bool,
    direct_lan: bool,
    key_changed: bool,
    wants_pairing: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendDeviceDto {
    id: String,
    name: String,
    platform: String,
    online: bool,
    same_network: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialUserDto {
    id: String,
    username: String,
    display_name: String,
    avatar_url: String,
    initials: String,
    online: bool,
    direct_lan: bool,
    relation: String,
    devices: Vec<FriendDeviceDto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialDto {
    friends: Vec<SocialUserDto>,
    incoming: Vec<SocialUserDto>,
    outgoing: Vec<SocialUserDto>,
    search: Vec<SocialUserDto>,
    error: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualDto {
    address: String,
    status: String,
    state: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferDto {
    id: String,
    file_name: String,
    details: String,
    progress: f32,
    state: &'static str,
    error: String,
    sending: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceivedDto {
    id: String,
    file_name: String,
    size: String,
    size_bytes: u64,
    from: String,
    path: String,
    category: &'static str,
    extension: String,
    exists: bool,
    modified_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardDto {
    text: String,
    from: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberDto {
    id: String,
    name: String,
    me: bool,
    online: bool,
    presence: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDto {
    id: String,
    kind: &'static str,
    title: String,
    initials: String,
    preview: String,
    timestamp: String,
    unread: usize,
    online: bool,
    direct_lan: bool,
    closed: bool,
    member_count: usize,
    members: Vec<MemberDto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyDto {
    id: String,
    author: String,
    excerpt: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDto {
    id: String,
    name: String,
    size: String,
    kind: &'static str,
    path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReactionDto {
    emoji: String,
    count: usize,
    mine: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageDto {
    id: String,
    author_id: String,
    author_name: String,
    author_initials: String,
    me: bool,
    text: String,
    time: String,
    edited: bool,
    pinned: bool,
    status: &'static str,
    reply_to: Option<ReplyDto>,
    attachments: Vec<AttachmentDto>,
    reactions: Vec<ReactionDto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsDto {
    auto_copy_received: bool,
    auto_update: bool,
    resume_hours: u64,
    receive_folder: String,
    notif_direct: bool,
    notif_groups: &'static str,
    notif_preview: bool,
    notif_sound: bool,
    presence: &'static str,
    theme: String,
    device_name: String,
    pseudo: String,
    bio: String,
    pronouns: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotDto {
    runtime: &'static str,
    version: String,
    device_id: String,
    device_name: String,
    device_platform: String,
    device_fingerprint: String,
    relay: RelayDto,
    account: Option<AccountDto>,
    direct_lan_count: usize,
    network_summary: String,
    firewall_blocked: bool,
    firewall_error: String,
    firewall_fixing: bool,
    local_addresses: Vec<String>,
    manual_addresses: Vec<ManualDto>,
    peers: Vec<PeerDto>,
    transfers: Vec<TransferDto>,
    received: Vec<ReceivedDto>,
    clipboard: Option<ClipboardDto>,
    status_text: String,
    chat_unread: usize,
    settings: SettingsDto,
    social: SocialDto,
    conversations: Vec<ConversationDto>,
}

fn initials_of(name: &str) -> String {
    let mut parts = name.split_whitespace().filter_map(|w| w.chars().find(|c| c.is_alphanumeric()));
    let a = parts.next().map(|c| c.to_uppercase().to_string()).unwrap_or_else(|| "?".into());
    let b = parts
        .next()
        .or_else(|| name.chars().filter(|c| c.is_alphanumeric()).nth(1))
        .map(|c| c.to_uppercase().to_string())
        .unwrap_or_default();
    format!("{a}{b}")
}

fn format_time(ms: u64) -> String {
    if ms == 0 {
        return String::new();
    }
    let secs = (ms / 1000) as i64;
    DateTime::from_timestamp(secs, 0)
        .map(|dt| dt.with_timezone(&Local).format("%H:%M").to_string())
        .unwrap_or_default()
}

fn file_extension_and_category(name: &str) -> (String, &'static str) {
    let ext = std::path::Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let cat = match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif" | "ico" => "image",
        "mp4" | "webm" | "mov" | "mkv" | "m4v" | "ogv" | "avi" => "video",
        "mp3" | "wav" | "ogg" | "flac" | "m4a" | "aac" | "opus" => "audio",
        "pdf" => "pdf",
        "txt" | "md" | "json" | "csv" | "log" | "rs" | "ts" | "tsx" | "js" | "jsx" | "html"
        | "css" | "toml" | "yaml" | "yml" | "xml" | "ini" | "sql" | "sh" | "ps1" | "py" => "text",
        "zip" | "rar" | "7z" | "tar" | "gz" | "xz" | "bz2" => "archive",
        _ => "file",
    };
    (ext.to_ascii_uppercase(), cat)
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return Err("données base64 invalides".into());
    }
    fn val(b: u8) -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("caractère base64 invalide".into()),
        }
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push(((b & 0x0F) << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push(((c & 0x03) << 6) | d);
            }
        }
    }
    Ok(out)
}

fn presence_str(p: Presence) -> &'static str {
    match p {
        Presence::Online => "online",
        Presence::Idle => "idle",
        Presence::Dnd => "dnd",
        Presence::Invisible | Presence::Offline => "invisible",
    }
}

fn parse_presence(raw: &str) -> Presence {
    match raw {
        "idle" => Presence::Idle,
        "dnd" => Presence::Dnd,
        "invisible" => Presence::Invisible,
        _ => Presence::Online,
    }
}

fn map_social_user(
    u: &SocialUserView,
    relation: &str,
    lan_ids: &std::collections::HashSet<String>,
) -> SocialUserDto {
    let direct_lan = u.devices.iter().any(|d| lan_ids.contains(&d.id));
    SocialUserDto {
        id: u.id.clone(),
        username: u.username.clone(),
        display_name: u.label().to_string(),
        avatar_url: u.avatar_url.clone(),
        initials: u.initials(),
        online: u.online || direct_lan,
        direct_lan,
        relation: relation.to_string(),
        devices: u
            .devices
            .iter()
            .map(|d| FriendDeviceDto {
                id: d.id.clone(),
                name: d.name.clone(),
                platform: d.platform.clone(),
                online: d.online,
                same_network: d.same_network,
            })
            .collect(),
    }
}

// ------------------------------------------------------------------ commandes

#[tauri::command]
pub fn get_snapshot(engine: State<'_, Engine>) -> SnapshotDto {
    let snap = engine.snapshot();
    let (relay_url, relay_connected, relay_error) = engine.relay_status();
    let lan_ids = engine.direct_lan_peer_ids();
    let lan_count = lan_ids.len();
    let profile = engine.my_profile();
    let social_raw = engine.social_snapshot();

    let network_summary = if lan_count > 0 {
        format!(
            "{lan_count} appareil{} en connexion directe rapide (LAN). Mise à jour automatique si le réseau change.",
            if lan_count > 1 { "s" } else { "" }
        )
    } else if relay_connected {
        "Connecté au serveur chiffré. L'accélération locale s'active seule dès qu'un ami partage votre réseau.".to_string()
    } else {
        "Recherche automatique du serveur sécurisé et du réseau local…".to_string()
    };

    let (firewall_blocked, firewall_fixing, firewall_error) = match &snap.firewall {
        FirewallState::Blocked => (true, false, String::new()),
        FirewallState::Fixing => (true, true, String::new()),
        FirewallState::Failed(e) => (true, false, e.clone()),
        _ => (false, false, String::new()),
    };

    let theme = match snap.settings.theme.as_deref() {
        Some("sombre") | Some("graphite") | Some("onyx") | Some("nuit") | Some("amethyste")
        | Some("foret") | Some("braise") | Some("ocean") => "dark",
        Some("systeme") => "system",
        _ => "light",
    }
    .to_string();

    let account = engine.account().map(|a| AccountDto {
        username: a.username,
        display_name: a.display_name,
        avatar_url: a.avatar_url,
        is_discord: a.is_discord,
        devices: a.devices,
    });

    let conversations = engine
        .conversations()
        .into_iter()
        .map(|c| {
            let direct_lan = c.members.iter().any(|m| !m.me && lan_ids.contains(&m.id));
            let online = c.members.iter().any(|m| !m.me && (m.online || lan_ids.contains(&m.id)));
            ConversationDto {
                id: c.id,
                kind: match c.kind {
                    ConversationKind::Direct => "direct",
                    ConversationKind::Group => "group",
                },
                initials: initials_of(&c.title),
                title: c.title,
                preview: c.last_preview,
                timestamp: format_time(c.last_ms),
                unread: c.unread,
                online,
                direct_lan,
                closed: c.closed,
                member_count: c.members.len(),
                members: c
                    .members
                    .into_iter()
                    .map(|m| MemberDto {
                        id: m.id,
                        name: m.name,
                        me: m.me,
                        online: m.online,
                        presence: presence_str(m.presence),
                    })
                    .collect(),
            }
        })
        .collect();

    SnapshotDto {
        runtime: "desktop",
        version: env!("CARGO_PKG_VERSION").to_string(),
        device_id: snap.identity.id,
        device_name: snap.identity.name.clone(),
        device_platform: snap.identity.platform,
        device_fingerprint: snap.identity.fingerprint,
        relay: RelayDto {
            url: relay_url,
            connected: relay_connected,
            error: relay_error,
        },
        account,
        direct_lan_count: lan_count,
        network_summary,
        firewall_blocked,
        firewall_error,
        firewall_fixing,
        local_addresses: snap.local_addresses,
        manual_addresses: snap
            .manual
            .into_iter()
            .map(|m| {
                let (status, state) = match (&m.peer_name, m.unresolved) {
                    (Some(name), _) => (format!("MagicPlus trouvé ({name})"), "found"),
                    (None, true) => ("Adresse introuvable".to_string(), "error"),
                    (None, false) => ("Pas de réponse pour l'instant".to_string(), "idle"),
                };
                ManualDto { address: m.address, status, state }
            })
            .collect(),
        peers: snap
            .peers
            .into_iter()
            .map(|p| {
                let direct_lan = lan_ids.contains(&p.id);
                PeerDto {
                    id: p.id,
                    name: p.name,
                    device_name: p.device_name,
                    alias: p.alias,
                    pseudo: p.pseudo,
                    platform: p.platform,
                    fingerprint: p.fingerprint,
                    trusted: p.trusted,
                    online: p.online,
                    direct_lan,
                    key_changed: p.key_changed,
                    wants_pairing: p.wants_pairing,
                }
            })
            .collect(),
        transfers: snap
            .transfers
            .into_iter()
            .map(|t| {
                let (state, error) = match t.state {
                    TransferState::Active => ("active", String::new()),
                    TransferState::Complete => ("done", String::new()),
                    TransferState::Paused(e) => ("paused", e),
                    TransferState::Failed(e) => ("failed", e),
                };
                TransferDto {
                    id: t.id,
                    file_name: t.file_name,
                    details: format!("{} ({})", format_size(t.size), t.peer_name),
                    progress: t.progress,
                    state,
                    error,
                    sending: t.sending,
                }
            })
            .collect(),
        received: snap
            .received
            .into_iter()
            .map(|r| {
                let (extension, category) = file_extension_and_category(&r.file_name);
                let meta = std::fs::metadata(&r.path).ok();
                let exists = meta.as_ref().map(|m| m.is_file()).unwrap_or(false);
                let modified_ms = meta
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                ReceivedDto {
                    id: r.id,
                    file_name: r.file_name,
                    size: format_size(r.size),
                    size_bytes: r.size,
                    from: r.from,
                    path: r.path.to_string_lossy().to_string(),
                    category,
                    extension,
                    exists,
                    modified_ms,
                }
            })
            .collect(),
        clipboard: snap.clipboard.map(|c| ClipboardDto { text: c.text, from: c.from }),
        status_text: snap.status,
        chat_unread: snap.chat_unread,
        settings: SettingsDto {
            auto_copy_received: snap.settings.auto_copy_received,
            auto_update: snap.settings.auto_update,
            resume_hours: snap.settings.resume_hours,
            receive_folder: snap.receive_folder.to_string_lossy().to_string(),
            notif_direct: snap.settings.notifications.direct,
            notif_groups: match snap.settings.notifications.groups {
                GroupNotifications::All => "all",
                GroupNotifications::Mentions => "mentions",
                GroupNotifications::Never => "never",
            },
            notif_preview: snap.settings.notifications.preview,
            notif_sound: snap.settings.notifications.sound,
            presence: presence_str(snap.settings.presence),
            theme,
            device_name: snap.identity.name,
            pseudo: snap.identity.pseudo,
            bio: profile.bio,
            pronouns: profile.pronouns,
        },
        social: SocialDto {
            friends: social_raw.friends.iter().map(|u| map_social_user(u, "friend", &lan_ids)).collect(),
            incoming: social_raw.incoming.iter().map(|u| map_social_user(u, "received", &lan_ids)).collect(),
            outgoing: social_raw.outgoing.iter().map(|u| map_social_user(u, "sent", &lan_ids)).collect(),
            search: social_raw
                .search
                .iter()
                .map(|u| {
                    let rel = if u.relation.is_empty() { "none" } else { u.relation.as_str() };
                    map_social_user(u, rel, &lan_ids)
                })
                .collect(),
            error: social_raw.error,
        },
        conversations,
    }
}

#[tauri::command]
pub async fn login_discord(engine: State<'_, Engine>) -> Result<(), String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.login_with_discord().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn logout_account(engine: State<'_, Engine>) -> Result<(), String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.logout_account(false).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn refresh_network(engine: State<'_, Engine>) -> Result<(), String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        eng.trigger_network_sync();
        eng.refresh_social_now().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn trust_peer(engine: State<'_, Engine>, peer_id: String) -> Result<(), String> {
    engine.trust(&peer_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn forget_peer(engine: State<'_, Engine>, peer_id: String) -> Result<(), String> {
    engine.forget(&peer_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_alias(engine: State<'_, Engine>, peer_id: String, alias: String) -> Result<(), String> {
    engine.set_alias(&peer_id, &alias).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_manual_address(engine: State<'_, Engine>, address: String) -> Result<(), String> {
    engine.add_manual_address(&address).map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_manual_address(engine: State<'_, Engine>, address: String) -> Result<(), String> {
    engine.remove_manual_address(&address).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn allow_firewall(engine: State<'_, Engine>) {
    engine.allow_firewall();
}

#[tauri::command]
pub async fn search_users(engine: State<'_, Engine>, query: String) -> Result<Vec<SocialUserDto>, String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let lan_ids = eng.direct_lan_peer_ids();
        let list = eng.search_social_users(&query).map_err(|e| e.to_string())?;
        Ok(list
            .iter()
            .map(|u| {
                let rel = if u.relation.is_empty() { "none" } else { u.relation.as_str() };
                map_social_user(u, rel, &lan_ids)
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn send_friend_request(engine: State<'_, Engine>, target: String) -> Result<String, String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.send_social_friend_request(&target).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn answer_friend_request(engine: State<'_, Engine>, user_id: String, accept: bool) -> Result<(), String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.answer_social_friend_request(&user_id, accept).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn remove_friend(engine: State<'_, Engine>, user_id: String) -> Result<(), String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.remove_social_friend(&user_id).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn get_messages(engine: State<'_, Engine>, conversation_id: String) -> Vec<MessageDto> {
    engine
        .messages(&conversation_id, 200)
        .into_iter()
        .filter(|m| !m.deleted)
        .map(|m| MessageDto {
            id: m.id,
            author_initials: initials_of(&m.author_name),
            author_id: m.author_id,
            author_name: m.author_name,
            me: m.mine,
            text: m.text,
            time: format_time(m.sent_ms),
            edited: m.edited,
            pinned: m.pinned_by.is_some(),
            status: match m.status {
                MessageStatus::Sending => "sending",
                MessageStatus::Delivered => "delivered",
                MessageStatus::Read(_) => "read",
                MessageStatus::None => "sent",
            },
            reply_to: m.reply.map(|r| ReplyDto {
                id: r.id,
                author: r.author_name,
                excerpt: r.excerpt,
            }),
            attachments: m
                .attachments
                .into_iter()
                .map(|a| AttachmentDto {
                    id: a.id,
                    name: a.file_name,
                    size: format_size(a.size),
                    kind: match a.kind {
                        AttachmentKind::Image | AttachmentKind::Gif | AttachmentKind::Sticker => "image",
                        _ => "file",
                    },
                    path: a.path.map(|p| p.to_string_lossy().to_string()),
                })
                .collect(),
            reactions: m
                .reactions
                .into_iter()
                .map(|r| ReactionDto { emoji: r.emoji, count: r.count, mine: r.mine })
                .collect(),
        })
        .collect()
}

#[tauri::command]
pub fn open_friend_chat(engine: State<'_, Engine>, user_id: String) -> Result<String, String> {
    engine.open_friend_chat(&user_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_direct_peer(engine: State<'_, Engine>, peer_id: String) -> Result<String, String> {
    engine.open_direct(&peer_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_group(engine: State<'_, Engine>, name: String, selected_ids: Vec<String>) -> Result<String, String> {
    engine.create_friend_group(&name, &selected_ids).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_members(engine: State<'_, Engine>, conversation_id: String, selected_ids: Vec<String>) -> Result<(), String> {
    engine.add_friends_to_group(&conversation_id, &selected_ids).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_group(engine: State<'_, Engine>, conversation_id: String, name: String) -> Result<(), String> {
    engine.rename_group(&conversation_id, &name).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn leave_group(engine: State<'_, Engine>, conversation_id: String) -> Result<(), String> {
    engine.leave_group(&conversation_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn send_message(
    engine: State<'_, Engine>,
    conversation_id: String,
    text: String,
    reply_to: Option<String>,
) -> Result<(), String> {
    engine
        .send_chat(&conversation_id, &text, reply_to.as_deref(), &[])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn edit_message(
    engine: State<'_, Engine>,
    conversation_id: String,
    message_id: String,
    text: String,
) -> Result<(), String> {
    engine.edit_chat(&conversation_id, &message_id, &text).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_message(
    engine: State<'_, Engine>,
    conversation_id: String,
    message_id: String,
) -> Result<(), String> {
    engine.delete_chat(&conversation_id, &message_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn toggle_reaction(
    engine: State<'_, Engine>,
    conversation_id: String,
    message_id: String,
    emoji: String,
) -> Result<(), String> {
    engine.toggle_reaction(&conversation_id, &message_id, &emoji).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pin_message(
    engine: State<'_, Engine>,
    conversation_id: String,
    message_id: String,
    pin: bool,
) -> Result<(), String> {
    engine.pin_chat(&conversation_id, &message_id, pin).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mark_read(engine: State<'_, Engine>, conversation_id: String) {
    engine.mark_read(&conversation_id);
}

#[tauri::command]
pub async fn attach_and_send(
    engine: State<'_, Engine>,
    conversation_id: String,
    text: String,
) -> Result<(), String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(files) = rfd::FileDialog::new().pick_files() else {
            return Ok(());
        };
        eng.send_chat(&conversation_id, &text, None, &files).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pick_and_send_files(
    engine: State<'_, Engine>,
    peer_ids: Option<Vec<String>>,
) -> Result<(), String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(files) = rfd::FileDialog::new().pick_files() {
            eng.send_files_to(files, peer_ids.as_deref());
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn send_paths(
    engine: State<'_, Engine>,
    paths: Vec<String>,
    peer_ids: Option<Vec<String>>,
) -> Result<usize, String> {
    let valid: Vec<PathBuf> = paths
        .into_iter()
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .collect();
    if valid.is_empty() {
        return Err("Aucun fichier valide à envoyer.".into());
    }
    let count = valid.len();
    engine.send_files_to(valid, peer_ids.as_deref());
    Ok(count)
}

#[tauri::command]
pub fn send_file_to_conversation(
    engine: State<'_, Engine>,
    conversation_id: String,
    path: String,
    text: Option<String>,
) -> Result<(), String> {
    let file = PathBuf::from(&path);
    if !file.is_file() {
        return Err("Fichier introuvable sur le disque.".into());
    }
    engine
        .send_chat(&conversation_id, text.as_deref().unwrap_or(""), None, &[file])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn send_clipboard_file(
    engine: State<'_, Engine>,
    file_name: String,
    data_base64: String,
    peer_ids: Option<Vec<String>>,
) -> Result<String, String> {
    let bytes = decode_base64(&data_base64)?;
    if bytes.is_empty() {
        return Err("Fichier collé vide.".into());
    }
    if bytes.len() > 64 * 1024 * 1024 {
        return Err("Image ou fichier collé trop volumineux (max 64 Mo).".into());
    }
    let safe_name: String = file_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let safe_name = if safe_name.is_empty() { "capture.png".to_string() } else { safe_name };
    let dir = std::env::temp_dir().join("magicplus-paste");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S-%3f");
    let dest = dir.join(format!("{ts}-{safe_name}"));
    std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    engine.send_files_to(vec![dest], peer_ids.as_deref());
    Ok(safe_name)
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .arg(format!("/select,{path}"))
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = std::path::Path::new(&path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or(path);
        std::process::Command::new("xdg-open")
            .arg(&parent)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn read_text_preview(path: String) -> Result<String, String> {
    use std::io::Read;
    let file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(65536);
    file.take(65536).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

#[tauri::command]
pub fn cancel_transfer(engine: State<'_, Engine>, id: String) {
    engine.cancel_transfer(&id);
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .arg(&path)
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn remove_received(engine: State<'_, Engine>, id: String) {
    engine.remove_received(&id);
}

#[tauri::command]
pub fn send_clipboard(engine: State<'_, Engine>, peer_ids: Option<Vec<String>>) {
    engine.send_clipboard_to(false, peer_ids);
}

#[tauri::command]
pub fn paste_received(engine: State<'_, Engine>) -> Result<(), String> {
    engine.paste_last_received();
    Ok(())
}

#[tauri::command]
pub fn copy_text(engine: State<'_, Engine>, text: String) -> Result<(), String> {
    engine.write_local_clipboard(&text).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_presence(engine: State<'_, Engine>, presence: String) -> Result<(), String> {
    engine.set_presence(parse_presence(&presence)).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    auto_copy_received: Option<bool>,
    auto_update: Option<bool>,
    notif_direct: Option<bool>,
    notif_preview: Option<bool>,
    notif_sound: Option<bool>,
    theme: Option<String>,
}

#[tauri::command]
pub fn update_settings(engine: State<'_, Engine>, patch: SettingsPatch) -> Result<(), String> {
    engine
        .update_settings(|s| {
            if let Some(v) = patch.auto_copy_received {
                s.auto_copy_received = v;
            }
            if let Some(v) = patch.auto_update {
                s.auto_update = v;
            }
            if let Some(v) = patch.notif_direct {
                s.notifications.direct = v;
            }
            if let Some(v) = patch.notif_preview {
                s.notifications.preview = v;
            }
            if let Some(v) = patch.notif_sound {
                s.notifications.sound = v;
            }
            if let Some(t) = patch.theme {
                s.theme = Some(match t.as_str() {
                    "dark" => "sombre".to_string(),
                    "system" => "systeme".to_string(),
                    _ => "clair".to_string(),
                });
            }
        })
        .map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePatch {
    device_name: Option<String>,
    pseudo: Option<String>,
}

#[tauri::command]
pub fn save_profile(engine: State<'_, Engine>, data: ProfilePatch) -> Result<(), String> {
    if let Some(name) = data.device_name {
        engine.set_device_name(&name).map_err(|e| e.to_string())?;
    }
    if let Some(pseudo) = data.pseudo {
        engine.set_pseudo(&pseudo).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn choose_receive_folder(engine: State<'_, Engine>) -> Result<Option<String>, String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder): Option<PathBuf> = rfd::FileDialog::new().pick_folder() else {
            return Ok(None);
        };
        let path = folder.to_string_lossy().to_string();
        eng.update_settings(|s| s.save_folder = Some(path.clone())).map_err(|e| e.to_string())?;
        Ok(Some(path))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_my_profile(engine: State<'_, Engine>) -> Result<serde_json::Value, String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.fetch_server_profile().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn update_my_profile(
    engine: State<'_, Engine>,
    patch: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.update_server_profile(patch).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pick_and_upload_profile_media(
    engine: State<'_, Engine>,
    kind: String,
) -> Result<Option<serde_json::Value>, String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let title = if kind == "avatar" {
            "Choisir un avatar"
        } else {
            "Choisir une bannière"
        };
        let Some(file): Option<PathBuf> = rfd::FileDialog::new()
            .set_title(title)
            .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp"])
            .pick_file()
        else {
            return Ok(None);
        };
        let value = eng
            .upload_server_profile_media(&kind, &file)
            .map_err(|e| e.to_string())?;
        Ok(Some(value))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn upload_profile_media_bytes(
    engine: State<'_, Engine>,
    kind: String,
    data_base64: String,
) -> Result<serde_json::Value, String> {
    let eng = engine.inner().clone();
    let bytes = decode_base64(&data_base64)?;
    tauri::async_runtime::spawn_blocking(move || {
        eng.upload_server_profile_media_bytes(&kind, &bytes)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_profile_media(
    engine: State<'_, Engine>,
    kind: String,
) -> Result<serde_json::Value, String> {
    let eng = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || eng.delete_server_profile_media(&kind).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

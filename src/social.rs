//! Réseau social unifié (amis, recherche d'utilisateurs, MP et groupes par ami) et échange
//! automatique des adresses locales (accélération LAN) via le relais MagicPlus.

use crate::engine::{lock, Engine, Inner};
use anyhow::{anyhow, bail, Context, Result};
use serde::Deserialize;
use std::{
    collections::HashSet,
    net::{Ipv4Addr, SocketAddr},
    sync::atomic::Ordering,
    time::Instant,
};

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialDeviceView {
    pub id: String,
    pub public_key: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub owner_id: String,
    #[serde(default)]
    pub owner_name: String,
    #[serde(default)]
    pub ips: Vec<String>,
    #[serde(default)]
    pub tcp_port: u16,
    #[serde(default)]
    pub discovery_port: u16,
    #[serde(default)]
    pub same_network: bool,
    #[serde(default)]
    pub online: bool,
    #[serde(default)]
    pub updated_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialUserView {
    pub id: String,
    pub username: String,
    pub display_name: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub online: bool,
    #[serde(default)]
    pub relation: String,
    #[serde(default)]
    pub devices: Vec<SocialDeviceView>,
}

impl SocialUserView {
    pub fn label(&self) -> &str {
        if self.display_name.trim().is_empty() {
            &self.username
        } else {
            &self.display_name
        }
    }

    pub fn initials(&self) -> String {
        let label = self.label().trim();
        let mut chars = label.chars().filter(|c| c.is_alphanumeric());
        let first = chars.next().map(|c| c.to_uppercase().to_string()).unwrap_or_else(|| "?".into());
        let second = label
            .split_whitespace()
            .nth(1)
            .and_then(|w| w.chars().find(|c| c.is_alphanumeric()))
            .or_else(|| chars.next())
            .map(|c| c.to_uppercase().to_string())
            .unwrap_or_default();
        format!("{first}{second}")
    }
}

#[derive(Debug, Clone, Default)]
pub struct SocialState {
    pub friends: Vec<SocialUserView>,
    pub incoming: Vec<SocialUserView>,
    pub outgoing: Vec<SocialUserView>,
    pub my_devices: Vec<SocialDeviceView>,
    pub search: Vec<SocialUserView>,
    pub search_query: String,
    pub public_ip: String,
    pub network_sig: String,
    pub last_sync: Option<Instant>,
    pub social_rev: Option<u64>,
    pub error: String,
}

pub(crate) enum FriendsPollResult {
    Changed,
    Unchanged,
    Legacy,
}

#[derive(Debug, Clone, Default)]
pub struct SocialSnapshot {
    pub friends: Vec<SocialUserView>,
    pub incoming: Vec<SocialUserView>,
    pub outgoing: Vec<SocialUserView>,
    pub my_devices: Vec<SocialDeviceView>,
    pub search: Vec<SocialUserView>,
    pub search_query: String,
    pub public_ip: String,
    pub network_sig: String,
    pub error: String,
}

/// Interfaces IPv4 utilisables pour l'accélération directe (hors loopback et cartes virtuelles).
pub(crate) fn active_lan_ipv4() -> (Vec<Ipv4Addr>, String) {
    let mut entries = Vec::new();
    let mut fallback = Vec::new();
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        for iface in interfaces {
            if iface.is_loopback() {
                continue;
            }
            let if_addrs::IfAddr::V4(addr) = iface.addr else { continue };
            if addr.ip.is_unspecified() || addr.ip.is_link_local() || addr.ip.is_multicast() {
                continue;
            }
            if crate::firewall::is_virtual_adapter(&iface.name) {
                fallback.push((iface.name, addr.ip, addr.netmask));
            } else {
                entries.push((iface.name, addr.ip, addr.netmask));
            }
        }
    }
    if entries.is_empty() {
        entries = fallback;
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    let mut ips: Vec<Ipv4Addr> = Vec::new();
    let mut sig_parts: Vec<String> = Vec::with_capacity(entries.len());
    for (name, ip, mask) in &entries {
        if !ips.contains(ip) {
            ips.push(*ip);
        }
        sig_parts.push(format!("{name}:{ip}/{mask}"));
    }
    (ips, sig_parts.join("|"))
}

fn json_err(body: &[u8], status: u16) -> String {
    serde_json::from_slice::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"].as_str().map(str::to_string))
        .unwrap_or_else(|| format!("erreur serveur ({status})"))
}

impl Inner {
    fn social_call(&self, method: &str, path: &str, body: Option<serde_json::Value>) -> Result<serde_json::Value> {
        self.social_call_timeout(method, path, body, 15)
    }

    fn social_call_timeout(
        &self,
        method: &str,
        path: &str,
        body: Option<serde_json::Value>,
        timeout_secs: u64,
    ) -> Result<serde_json::Value> {
        let url = self.relay_url().ok_or_else(|| anyhow!("serveur non configuré"))?;
        let text = body.map(|b| b.to_string());
        let payload = text.as_ref().map(|t| (t.as_bytes(), "application/json"));
        let response = self.relay_call(&url, method, path, payload, timeout_secs)?;
        if response.status >= 400 {
            bail!("{}", json_err(&response.body, response.status));
        }
        serde_json::from_slice(&response.body).context("réponse serveur illisible")
    }

    fn apply_friends_payload(
        &self,
        data: &serde_json::Value,
        public_ip: Option<String>,
        network_sig: Option<String>,
    ) {
        let rev = data["rev"].as_u64();
        let friends: Vec<SocialUserView> = serde_json::from_value(data["friends"].clone()).unwrap_or_default();
        let incoming: Vec<SocialUserView> = serde_json::from_value(data["incoming"].clone()).unwrap_or_default();
        let outgoing: Vec<SocialUserView> = serde_json::from_value(data["outgoing"].clone()).unwrap_or_default();
        let my_devices: Vec<SocialDeviceView> = serde_json::from_value(data["myDevices"].clone()).unwrap_or_default();

        // Associe automatiquement tous les appareils de nos amis acceptés et de notre compte,
        // et alimente les candidats UDP directs pour activer l'accélération LAN sans saisie IP.
        let mut candidates: std::collections::HashMap<String, Vec<SocketAddr>> = std::collections::HashMap::new();
        let mut newly_added = false;
        let my_id = self.identity.read().unwrap_or_else(|p| p.into_inner()).id.clone();

        let mut ingest_device = |dev: &SocialDeviceView, display_fallback: &str| {
            if dev.id == my_id || dev.public_key.is_empty() {
                return;
            }
            let nice_name = if dev.name.trim().is_empty() {
                display_fallback.to_string()
            } else {
                dev.name.clone()
            };
            let known_same = lock(&self.trusted).get(&dev.id).is_some_and(|t| t.public_key == dev.public_key);
            if !known_same {
                let platform = if dev.platform.is_empty() { "Internet" } else { dev.platform.as_str() };
                self.befriend(&dev.id, &nice_name, platform, &dev.public_key);
                newly_added = true;
            }
            if !display_fallback.trim().is_empty() {
                lock(&self.pseudos).entry(dev.id.clone()).or_insert_with(|| display_fallback.to_string());
            }
            let mut addrs = Vec::new();
            let port = if dev.discovery_port > 0 { dev.discovery_port } else { self.cfg.discovery_port };
            for raw_ip in &dev.ips {
                if let Ok(ip) = raw_ip.parse::<Ipv4Addr>() {
                    addrs.push(SocketAddr::from((ip, port)));
                }
            }
            if !addrs.is_empty() {
                candidates.insert(dev.id.clone(), addrs);
            }
        };

        let my_label = lock(&self.account)
            .as_ref()
            .and_then(|a| a.display_name.clone().or_else(|| Some(a.username.clone())))
            .unwrap_or_default();
        for dev in &my_devices {
            ingest_device(dev, &my_label);
        }
        for friend in &friends {
            let label = friend.label().to_string();
            for dev in &friend.devices {
                ingest_device(dev, &label);
            }
        }
        *lock(&self.direct_candidates) = candidates;

        // Met aussi à jour la liste d'appareils du compte courant.
        let account_devs: Vec<crate::account::AccountDevice> = my_devices
            .iter()
            .map(|d| crate::account::AccountDevice {
                id: d.id.clone(),
                public_key: d.public_key.clone(),
                name: if d.name.is_empty() { d.id.clone() } else { d.name.clone() },
            })
            .collect();
        if !account_devs.is_empty() {
            *lock(&self.account_devices) = account_devs;
        }

        {
            let mut st = lock(&self.social);
            st.friends = friends;
            st.incoming = incoming;
            st.outgoing = outgoing;
            st.my_devices = my_devices;
            if let Some(ip) = public_ip {
                st.public_ip = ip;
            }
            if let Some(sig) = network_sig {
                st.network_sig = sig;
            }
            if rev.is_some() {
                st.social_rev = rev;
            }
            st.last_sync = Some(Instant::now());
            st.error.clear();
        }
        self.touch();
        self.canonicalize_friend_chats();
        if newly_added {
            self.force_reannounce.store(true, Ordering::SeqCst);
        }
    }

    /// Attente longue sur les changements d'amis / demandes / profils (temps réel via le relais).
    pub(crate) fn poll_friends(&self, wait_secs: u64) -> Result<FriendsPollResult> {
        let since = lock(&self.social).social_rev;
        let path = match since {
            Some(rev) => format!("/v1/friends?since={rev}&wait={wait_secs}"),
            None => format!("/v1/friends?wait={wait_secs}"),
        };
        let data = self.social_call_timeout("GET", &path, None, wait_secs + 20)?;
        let rev = data["rev"].as_u64();
        let changed = data["changed"].as_bool();
        match (changed, rev) {
            (Some(false), Some(new_rev)) => {
                lock(&self.social).social_rev = Some(new_rev);
                Ok(FriendsPollResult::Unchanged)
            }
            (Some(true), Some(_)) => {
                self.apply_friends_payload(&data, None, None);
                let _ = self.relay_replay_history();
                Ok(FriendsPollResult::Changed)
            }
            _ => {
                // Ancien relais sans support long-poll sur /v1/friends.
                self.apply_friends_payload(&data, None, None);
                Ok(FriendsPollResult::Legacy)
            }
        }
    }

    /// Signale au relais nos adresses locales actuelles et récupère les amis + appareils du
    /// compte + candidats IPv4 pour l'accélération directe automatique.
    pub(crate) fn sync_social_and_network(&self) -> Result<()> {
        let (ips, sig) = active_lan_ipv4();
        let (name, platform) = {
            let id = self.identity.read().unwrap_or_else(|p| p.into_inner());
            let label = if id.pseudo.trim().is_empty() { id.name.clone() } else { id.pseudo.clone() };
            (label, id.platform.clone())
        };
        let ip_strings: Vec<String> = ips.iter().map(|ip| ip.to_string()).collect();
        let report = serde_json::json!({
            "name": name,
            "platform": platform,
            "ips": ip_strings,
            "tcpPort": self.cfg.transfer_port,
            "discoveryPort": self.cfg.discovery_port,
            "networkSig": sig,
        });
        let resp = self.social_call("POST", "/v1/network/endpoints", Some(report))?;
        let public_ip = resp["publicIp"].as_str().unwrap_or("").to_string();

        let has_discord = lock(&self.account).as_ref().is_some_and(|a| a.discord_id.is_some());
        if !has_discord {
            let mut st = lock(&self.social);
            st.public_ip = public_ip;
            st.network_sig = sig;
            st.last_sync = Some(Instant::now());
            return Ok(());
        }

        let data = self.social_call("GET", "/v1/friends", None)?;
        self.apply_friends_payload(&data, Some(public_ip), Some(sig));
        let _ = self.relay_replay_history();
        Ok(())
    }

    /// Purge les routes locales (UDP) quand le réseau local change brusquement, pour éviter de
    /// rester bloqué sur une ancienne IP locale.
    pub(crate) fn on_network_changed(&self, new_sig: String) {
        let mut peers = lock(&self.peers);
        let now_ips: Vec<Ipv4Addr> = active_lan_ipv4().0;
        for peer in peers.values_mut() {
            if let std::net::IpAddr::V4(ip) = peer.ip {
                let reachable_hint = now_ips.iter().any(|local| {
                    let lo = local.octets();
                    let po = ip.octets();
                    (lo[0] == po[0] && lo[1] == po[1] && lo[2] == po[2]) || (lo[0] == 100 && po[0] == 100)
                });
                if !reachable_hint {
                    peer.udp_seen = None;
                }
            }
        }
        drop(peers);
        lock(&self.social).network_sig = new_sig;
        self.force_network_sync.store(true, Ordering::SeqCst);
        self.force_reannounce.store(true, Ordering::SeqCst);
        self.touch();
    }
}

impl Engine {
    /// Vrai pour cet appareil et pour les autres appareils du même compte.
    pub fn is_own_device(&self, id: &str) -> bool {
        self.inner.is_own_device(id)
    }

    /// État instantané des amis, demandes et recherche (sans bloquer l'interface).
    pub fn social_snapshot(&self) -> SocialSnapshot {
        let st = lock(&self.inner.social);
        SocialSnapshot {
            friends: st.friends.clone(),
            incoming: st.incoming.clone(),
            outgoing: st.outgoing.clone(),
            my_devices: st.my_devices.clone(),
            search: st.search.clone(),
            search_query: st.search_query.clone(),
            public_ip: st.public_ip.clone(),
            network_sig: st.network_sig.clone(),
            error: st.error.clone(),
        }
    }

    /// Force une synchronisation réseau + amis immédiatement.
    pub fn trigger_network_sync(&self) {
        self.inner.force_network_sync.store(true, Ordering::SeqCst);
        self.inner.force_reannounce.store(true, Ordering::SeqCst);
    }

    /// Force un rafraîchissement synchrone (depuis un thread de fond).
    pub fn refresh_social_now(&self) -> Result<()> {
        self.inner.sync_social_and_network()
    }

    /// Nombre d'appareils joints en direct (LAN accéléré) en ce moment.
    pub fn direct_lan_count(&self) -> usize {
        lock(&self.inner.peers).values().filter(|p| p.udp_online()).count()
    }

    /// Identifiants des appareils joints directement sur le réseau local (accélération active).
    pub fn direct_lan_peer_ids(&self) -> HashSet<String> {
        lock(&self.inner.peers)
            .iter()
            .filter(|(_, p)| p.udp_online())
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Recherche des utilisateurs par pseudo ou nom affiché.
    pub fn search_social_users(&self, query: &str) -> Result<Vec<SocialUserView>> {
        let trimmed = query.trim();
        let encoded = url_encode(trimmed);
        let data = self.inner.social_call("GET", &format!("/v1/users/search?q={encoded}"), None)?;
        let users: Vec<SocialUserView> = serde_json::from_value(data["users"].clone()).unwrap_or_default();
        {
            let mut st = lock(&self.inner.social);
            st.search_query = trimmed.to_string();
            st.search = users.clone();
            st.error.clear();
        }
        self.inner.touch();
        Ok(users)
    }

    /// Envoie une demande d'ami (par pseudo, nom affiché ou identifiant).
    pub fn send_social_friend_request(&self, target: &str) -> Result<String> {
        let target = target.trim();
        if target.is_empty() {
            bail!("indiquez un pseudo à ajouter");
        }
        let resp = self.inner.social_call("POST", "/v1/friends/request", Some(serde_json::json!({ "target": target })))?;
        let status = resp["status"].as_str().unwrap_or("pending").to_string();
        let _ = self.inner.sync_social_and_network();
        let query = lock(&self.inner.social).search_query.clone();
        if !query.is_empty() {
            let _ = self.search_social_users(&query);
        }
        let msg = if status == "accepted" {
            format!("{target} est maintenant dans vos amis")
        } else {
            format!("Demande d'ami envoyée à {target}")
        };
        self.set_status(msg.clone());
        Ok(msg)
    }

    /// Accepte ou refuse une demande d'ami (ou annule une demande envoyée).
    pub fn answer_social_friend_request(&self, user_id: &str, accept: bool) -> Result<()> {
        self.inner.social_call(
            "POST",
            "/v1/friends/answer",
            Some(serde_json::json!({ "userId": user_id, "accept": accept })),
        )?;
        let _ = self.inner.sync_social_and_network();
        let query = lock(&self.inner.social).search_query.clone();
        if !query.is_empty() {
            let _ = self.search_social_users(&query);
        }
        self.set_status(if accept { "Demande d'ami acceptée" } else { "Demande retirée" });
        Ok(())
    }

    /// Retire un ami de sa liste.
    pub fn remove_social_friend(&self, user_id: &str) -> Result<()> {
        self.inner.social_call("DELETE", &format!("/v1/friends/{user_id}"), None)?;
        let _ = self.inner.sync_social_and_network();
        self.set_status("Ami retiré");
        Ok(())
    }

    /// Ouvre ou crée le message privé avec un ami. L'identifiant est dérivé des deux comptes
    /// Discord, donc le même sur le bureau, le web et tous les appareils.
    pub fn open_friend_chat(&self, user_id: &str) -> Result<String> {
        let friend = lock(&self.inner.social)
            .friends
            .iter()
            .find(|f| f.id == user_id || f.username.eq_ignore_ascii_case(user_id))
            .cloned()
            .ok_or_else(|| anyhow!("cet utilisateur n'est pas encore dans vos amis"))?;
        if friend.devices.is_empty() {
            bail!("{} n'a pas encore d'appareil connecté à MagicPlus", friend.label());
        }
        let my_discord = lock(&self.inner.account)
            .as_ref()
            .and_then(|a| a.discord_id.clone())
            .ok_or_else(|| anyhow!("connectez-vous d'abord avec Discord"))?;
        let me = self.inner.identity.read().unwrap_or_else(|p| p.into_inner()).id.clone();
        for dev in &friend.devices {
            if dev.id != me && !dev.public_key.is_empty() {
                let platform = if dev.platform.is_empty() { "Internet" } else { dev.platform.as_str() };
                self.inner.befriend(&dev.id, friend.label(), platform, &dev.public_key);
            }
        }
        let my_other: Vec<crate::protocol::MemberInfo> = lock(&self.inner.social)
            .my_devices
            .iter()
            .filter(|d| d.id != me && !d.public_key.is_empty())
            .map(|d| crate::protocol::MemberInfo {
                id: d.id.clone(),
                name: if d.name.is_empty() { d.id.clone() } else { d.name.clone() },
                platform: if d.platform.is_empty() { "Internet".into() } else { d.platform.clone() },
                public_key: d.public_key.clone(),
            })
            .collect();
        let mut members = vec![self.inner.me_as_member()];
        for dev in &friend.devices {
            if dev.id == me || dev.public_key.is_empty() {
                continue;
            }
            members.push(crate::protocol::MemberInfo {
                id: dev.id.clone(),
                name: friend.label().to_string(),
                platform: if dev.platform.is_empty() { "Internet".into() } else { dev.platform.clone() },
                public_key: dev.public_key.clone(),
            });
        }
        members.extend(my_other);
        if members.len() < 2 {
            bail!("aucun appareil joignable pour {}", friend.label());
        }
        let id = crate::chat::user_direct_id(&my_discord, &friend.id);
        self.inner.ensure_user_direct(&id, members)?;
        Ok(id)
    }

    /// Crée un groupe à partir d'une sélection d'amis (ou d'appareils hérités).
    pub fn create_friend_group(&self, name: &str, selected_ids: &[String]) -> Result<String> {
        let member_devices = self.expand_friend_or_device_ids(selected_ids)?;
        if member_devices.is_empty() {
            bail!("sélectionnez au moins un ami ayant un appareil connecté");
        }
        self.create_group(name, &member_devices)
    }

    /// Ajoute une sélection d'amis (tous leurs appareils) à un groupe existant.
    pub fn add_friends_to_group(&self, conversation: &str, selected_ids: &[String]) -> Result<()> {
        let member_devices = self.expand_friend_or_device_ids(selected_ids)?;
        if member_devices.is_empty() {
            bail!("sélectionnez au moins un ami");
        }
        self.add_group_members(conversation, &member_devices)
    }

    fn expand_friend_or_device_ids(&self, selected_ids: &[String]) -> Result<Vec<String>> {
        let me = self.inner.identity.read().unwrap_or_else(|p| p.into_inner()).id.clone();
        let (friends, my_devices) = {
            let st = lock(&self.inner.social);
            (st.friends.clone(), st.my_devices.clone())
        };
        let mut out = Vec::new();
        for sid in selected_ids {
            if let Some(friend) = friends.iter().find(|f| &f.id == sid) {
                for dev in &friend.devices {
                    if dev.id != me && !dev.public_key.is_empty() {
                        let platform = if dev.platform.is_empty() { "Internet" } else { dev.platform.as_str() };
                        self.inner.befriend(&dev.id, friend.label(), platform, &dev.public_key);
                        out.push(dev.id.clone());
                    }
                }
            } else if sid != &me {
                // Fallback : appareil hérité déjà associé directement.
                out.push(sid.clone());
            }
        }
        for dev in &my_devices {
            if dev.id != me && !dev.public_key.is_empty() {
                out.push(dev.id.clone());
            }
        }
        out.sort();
        out.dedup();
        Ok(out)
    }
}

fn url_encode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

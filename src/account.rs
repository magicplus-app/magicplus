//! Compte MagicPlus (pseudo + mot de passe), géré avec le relais (`relais/src/accounts.rs`).
//!
//! Le mot de passe ne quitte jamais l'appareil. Argon2id (avec le sel du compte) en tire :
//! - une **clé de connexion**, envoyée au relais qui n'en garde qu'une empreinte ;
//! - une **clé de coffre**, jamais envoyée, qui chiffre le **coffre** (XChaCha20-Poly1305) :
//!   clé d'identité du compte (X25519), clé de signature (Ed25519), clé d'historique.
//!
//! Une **clé de secours** (32 caractères à noter) chiffre une copie du coffre : elle permet de
//! retrouver le compte et de choisir un nouveau mot de passe. Sans mot de passe ni clé de secours,
//! le coffre est perdu (le relais ne peut pas l'ouvrir).
//!
//! La liste des appareils du compte est signée avec la clé de signature : le relais la vérifie,
//! et les amis aussi.

use crate::{
    crypto,
    engine::{lock, Engine},
};
use anyhow::{anyhow, bail, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use crypto_box::aead::{rand_core::RngCore, OsRng};
use ed25519_dalek::{Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const ACCOUNT_FILE: &str = "compte.json";
pub const MIN_PASSWORD: usize = 8;

/// Pseudo valide (mêmes règles que le relais).
pub fn valid_username(name: &str) -> bool {
    (3..=32).contains(&name.len())
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '.')
        && !name.starts_with('.')
        && !name.ends_with('.')
}

/// Pseudo tel que saisi → forme du compte (minuscules, sans espaces autour).
pub fn normalize_username(name: &str) -> String {
    name.trim().to_lowercase()
}

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0_u8; N];
    OsRng.fill_bytes(&mut bytes);
    bytes
}

// ------------------------------------------------------------------ clés

/// Clés tirées du mot de passe : (connexion, coffre).
pub fn derive(password: &str, salt: &[u8]) -> Result<([u8; 32], [u8; 32])> {
    use argon2::{Algorithm, Argon2, Params, Version};
    // 64 Mo, 3 passes : environ une demi-seconde, et très coûteux à deviner en masse.
    let params = Params::new(64 * 1024, 3, 1, Some(64)).map_err(|e| anyhow!("argon2 : {e}"))?;
    let mut out = [0_u8; 64];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut out)
        .map_err(|e| anyhow!("argon2 : {e}"))?;
    let (auth, vault) = out.split_at(32);
    Ok((auth.try_into()?, vault.try_into()?))
}

const RECOVERY_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// Clé de secours lisible : 20 octets aléatoires → 32 caractères, par groupes de 4.
pub fn new_recovery_key() -> String {
    let bytes: [u8; 20] = random();
    let mut bits: u64 = 0;
    let mut count = 0;
    let mut out = String::new();
    for byte in bytes {
        bits = (bits << 8) | byte as u64;
        count += 8;
        while count >= 5 {
            count -= 5;
            out.push(RECOVERY_ALPHABET[((bits >> count) & 31) as usize] as char);
        }
    }
    out.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join("-")
}

/// Clé de secours saisie → ses 20 octets (tirets, espaces et minuscules tolérés ; O/0 et I/1 aussi).
pub fn parse_recovery_key(text: &str) -> Result<[u8; 20]> {
    let clean: String = text
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| match c.to_ascii_uppercase() {
            'O' | '0' => 'Q',
            'I' | '1' => 'J',
            other => other,
        })
        .collect();
    if clean.len() != 32 {
        bail!("la clé de secours a 32 caractères");
    }
    let mut bits: u64 = 0;
    let mut count = 0;
    let mut out = Vec::with_capacity(20);
    for c in clean.bytes() {
        let value = RECOVERY_ALPHABET.iter().position(|a| *a == c).ok_or_else(|| anyhow!("caractère inattendu dans la clé de secours"))?;
        bits = (bits << 5) | value as u64;
        count += 5;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    out.try_into().map_err(|_| anyhow!("clé de secours invalide"))
}

/// Clés tirées de la clé de secours : (preuve pour le relais, clé de la copie du coffre).
fn recovery_keys(recovery: &[u8; 20]) -> ([u8; 32], [u8; 32]) {
    let hash = |label: &str| -> [u8; 32] {
        let mut hasher = Sha256::new();
        hasher.update(label.as_bytes());
        hasher.update(recovery);
        hasher.finalize().into()
    };
    (hash("magicplus-recovery-auth"), hash("magicplus-recovery-vault"))
}

// ------------------------------------------------------------------ coffre

/// Contenu du coffre (et de `compte.json` sur les appareils connectés).
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccountKeys {
    pub username: String,
    /// Identité du compte (X25519), clé de signature (Ed25519), clé d'historique.
    pub account_secret: String,
    pub sign_secret: String,
    pub history_key: String,
    #[serde(default)]
    pub devices_version: u64,
    #[serde(default)]
    pub discord_id: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

impl AccountKeys {
    fn generate(username: &str) -> Self {
        Self {
            username: username.to_string(),
            account_secret: B64.encode(crypto::generate_keypair().to_bytes()),
            sign_secret: B64.encode(random::<32>()),
            history_key: B64.encode(random::<32>()),
            devices_version: 0,
            discord_id: None,
            display_name: None,
            avatar_url: None,
        }
    }

    fn signing(&self) -> Result<SigningKey> {
        let seed: [u8; 32] = B64.decode(&self.sign_secret)?.try_into().map_err(|_| anyhow!("clé de signature abîmée"))?;
        Ok(SigningKey::from_bytes(&seed))
    }

    fn account_public(&self) -> Result<String> {
        Ok(crypto::public_to_b64(&crypto::secret_from_b64(&self.account_secret)?.public_key()))
    }
}

/// Chiffre le coffre (nonce de 24 octets puis texte chiffré ; le pseudo est authentifié avec).
fn seal_vault(key: &[u8; 32], keys: &AccountKeys) -> Result<Vec<u8>> {
    let mut inner = keys.clone();
    inner.devices_version = 0;
    let plain = serde_json::to_vec(&inner)?;
    let nonce: [u8; 24] = random();
    let cipher = XChaCha20Poly1305::new(key.into());
    let sealed = cipher
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: &plain, aad: keys.username.as_bytes() })
        .map_err(|_| anyhow!("chiffrement du coffre"))?;
    Ok([nonce.to_vec(), sealed].concat())
}

fn open_vault(key: &[u8; 32], username: &str, sealed: &[u8]) -> Result<AccountKeys> {
    if sealed.len() < 24 {
        bail!("coffre abîmé");
    }
    let (nonce, cipher_text) = sealed.split_at(24);
    let plain = XChaCha20Poly1305::new(key.into())
        .decrypt(XNonce::from_slice(nonce), Payload { msg: cipher_text, aad: username.as_bytes() })
        .map_err(|_| anyhow!("coffre impossible à ouvrir"))?;
    let keys: AccountKeys = serde_json::from_slice(&plain).context("coffre illisible")?;
    if keys.username != username {
        bail!("ce coffre n'est pas celui de ce compte");
    }
    Ok(keys)
}

// ------------------------------------------------------------------ liste des appareils

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountDevice {
    pub id: String,
    pub public_key: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceList {
    pub username: String,
    pub version: u64,
    pub devices: Vec<AccountDevice>,
}

/// Document signé tel qu'échangé avec le relais (JSON exact et signature, en base64).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignedDevices {
    pub doc: String,
    pub sig: String,
}

fn sign_devices(signing: &SigningKey, list: &DeviceList) -> Result<SignedDevices> {
    let doc = serde_json::to_vec(list)?;
    Ok(SignedDevices { doc: B64.encode(&doc), sig: B64.encode(signing.sign(&doc).to_bytes()) })
}

/// Vérifie une liste signée avec la clé de signature du compte (base64) et la renvoie.
pub fn verify_devices(signed: &SignedDevices, sign_key: &str, username: &str) -> Result<DeviceList> {
    let key: [u8; 32] = B64.decode(sign_key)?.try_into().map_err(|_| anyhow!("clé de signature invalide"))?;
    let key = VerifyingKey::from_bytes(&key).map_err(|_| anyhow!("clé de signature invalide"))?;
    let doc = B64.decode(&signed.doc)?;
    let sig = ed25519_dalek::Signature::from_slice(&B64.decode(&signed.sig)?).map_err(|_| anyhow!("signature invalide"))?;
    key.verify(&doc, &sig).map_err(|_| anyhow!("liste d'appareils falsifiée"))?;
    let list: DeviceList = serde_json::from_slice(&doc)?;
    if list.username != username {
        bail!("liste d'appareils d'un autre compte");
    }
    Ok(list)
}

// ------------------------------------------------------------------ moteur

/// Compte de cet appareil, pour l'interface.
#[derive(Debug, Clone, PartialEq)]
pub struct AccountView {
    pub username: String,
    /// Nom affiché (Discord ou pseudo).
    pub display_name: String,
    /// URL d'avatar Discord si disponible.
    pub avatar_url: Option<String>,
    /// Appareils du compte (nom affiché), dont celui-ci.
    pub devices: Vec<String>,
    /// Vrai si connecté via Discord OAuth2 (pas de mot de passe local).
    pub is_discord: bool,
    /// Identifiant Discord du compte, s'il est lié.
    pub discord_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Opened {
    sign_key: String,
    vault: String,
    devices: SignedDevices,
    version: u64,
}

impl Engine {
    fn relay_url(&self) -> Result<String> {
        self.inner.relay_url().ok_or_else(|| anyhow!("pas de relais : les comptes ont besoin d'Internet"))
    }

    /// Requête JSON au relais (avec la session de cet appareil).
    fn account_call(&self, method: &str, path: &str, body: Option<serde_json::Value>) -> Result<serde_json::Value> {
        let url = self.relay_url()?;
        let text = body.map(|b| b.to_string());
        let response = self.inner.relay_call(&url, method, path, text.as_deref().map(|t| (t.as_bytes(), "application/json")), 30)?;
        let value: serde_json::Value = serde_json::from_slice(&response.body).unwrap_or_default();
        if response.status != 200 {
            bail!("{}", value["error"].as_str().map(str::to_string).unwrap_or_else(|| format!("erreur {}", response.status)));
        }
        Ok(value)
    }

    fn this_device(&self) -> AccountDevice {
        let identity = self.inner.identity.read().unwrap_or_else(|p| p.into_inner());
        AccountDevice { id: identity.id.clone(), public_key: identity.public_key.clone(), name: identity.name.clone() }
    }

    fn save_account(&self, keys: &AccountKeys) -> Result<()> {
        self.inner.store.save(ACCOUNT_FILE, keys)?;
        *lock(&self.inner.account) = Some(keys.clone());
        self.inner.touch();
        Ok(())
    }

    /// Compte de cet appareil (s'il en a un).
    pub fn account(&self) -> Option<AccountView> {
        let keys = lock(&self.inner.account).clone()?;
        let is_discord = keys.discord_id.is_some();
        let display_name = keys.display_name.clone().unwrap_or_else(|| keys.username.clone());
        let username = keys.username;
        let avatar_url = keys.avatar_url;
        let devices = lock(&self.inner.account_devices).iter().map(|d| if d.name.is_empty() { d.id.clone() } else { d.name.clone() }).collect();
        let discord_id = keys.discord_id;
        Some(AccountView { username, display_name, avatar_url, devices, is_discord, discord_id })
    }

    /// Crée un compte avec cet appareil. Renvoie la clé de secours, à noter.
    pub fn create_account(&self, username: &str, password: &str) -> Result<String> {
        let username = normalize_username(username);
        if !valid_username(&username) {
            bail!("pseudo : 3 à 32 lettres minuscules sans accent, chiffres, _ ou .");
        }
        if password.chars().count() < MIN_PASSWORD {
            bail!("mot de passe : {MIN_PASSWORD} caractères au moins");
        }
        if lock(&self.inner.account).is_some() {
            bail!("cet appareil a déjà un compte");
        }
        let salt: [u8; 16] = random();
        let (auth, vault_key) = derive(password, &salt)?;
        let recovery = new_recovery_key();
        let (recovery_auth, recovery_vault_key) = recovery_keys(&parse_recovery_key(&recovery)?);
        let mut keys = AccountKeys::generate(&username);
        let list = DeviceList { username: username.clone(), version: 1, devices: vec![self.this_device()] };
        let signing = keys.signing()?;
        self.account_call(
            "POST",
            "/v1/accounts",
            Some(serde_json::json!({
                "username": username,
                "salt": B64.encode(salt),
                "authKey": B64.encode(auth),
                "recoveryAuth": B64.encode(recovery_auth),
                "accountKey": keys.account_public()?,
                "signKey": B64.encode(signing.verifying_key().as_bytes()),
                "vault": B64.encode(seal_vault(&vault_key, &keys)?),
                "recoveryVault": B64.encode(seal_vault(&recovery_vault_key, &keys)?),
                "devices": sign_devices(&signing, &list)?,
            })),
        )?;
        keys.devices_version = 1;
        *lock(&self.inner.account_devices) = list.devices;
        self.save_account(&keys)?;
        self.set_status(format!("Compte « {username} » créé"));
        Ok(recovery)
    }

    /// Ouvre le coffre reçu, puis ajoute cet appareil à la liste signée du compte.
    fn join_account(&self, username: &str, opened: Opened, vault_key: &[u8; 32]) -> Result<AccountKeys> {
        let mut keys = open_vault(vault_key, username, &B64.decode(&opened.vault)?)?;
        let signing = keys.signing()?;
        if B64.encode(signing.verifying_key().as_bytes()) != opened.sign_key {
            bail!("le coffre ne correspond pas au compte annoncé par le relais");
        }
        let mut list = verify_devices(&opened.devices, &opened.sign_key, username)?;
        let me = self.this_device();
        list.devices.retain(|d| d.id != me.id);
        list.devices.push(me);
        list.version = opened.version + 1;
        self.account_call("PUT", &format!("/v1/accounts/{username}/devices"), Some(serde_json::to_value(sign_devices(&signing, &list)?)?))?;
        keys.devices_version = list.version;
        self.inner.trust_account_devices(username, &list.devices);
        *lock(&self.inner.account_devices) = list.devices;
        self.save_account(&keys)?;
        Ok(keys)
    }

    /// Connexion à un compte existant depuis cet appareil.
    pub fn login_account(&self, username: &str, password: &str) -> Result<()> {
        let username = normalize_username(username);
        if lock(&self.inner.account).is_some() {
            bail!("cet appareil a déjà un compte : déconnectez-le d'abord");
        }
        let salt = self.account_call("GET", &format!("/v1/accounts/{username}/salt"), None)?;
        let salt = B64.decode(salt["salt"].as_str().unwrap_or("")).context("sel illisible")?;
        let (auth, vault_key) = derive(password, &salt)?;
        let opened: Opened = serde_json::from_value(self.account_call(
            "POST",
            &format!("/v1/accounts/{username}/login"),
            Some(serde_json::json!({ "authKey": B64.encode(auth) })),
        )?)?;
        self.join_account(&username, opened, &vault_key)?;
        self.set_status(format!("Connecté au compte « {username} »"));
        Ok(())
    }

    /// Mot de passe oublié : la clé de secours ouvre le compte ; on choisit un nouveau mot de
    /// passe et une **nouvelle** clé de secours est renvoyée (l'ancienne ne sert plus).
    pub fn recover_account(&self, username: &str, recovery_key: &str, new_password: &str) -> Result<String> {
        let username = normalize_username(username);
        if new_password.chars().count() < MIN_PASSWORD {
            bail!("mot de passe : {MIN_PASSWORD} caractères au moins");
        }
        if lock(&self.inner.account).is_some() {
            bail!("cet appareil a déjà un compte : déconnectez-le d'abord");
        }
        let (recovery_auth, recovery_vault_key) = recovery_keys(&parse_recovery_key(recovery_key)?);
        let opened: Opened = serde_json::from_value(self.account_call(
            "POST",
            &format!("/v1/accounts/{username}/recover"),
            Some(serde_json::json!({ "recoveryAuth": B64.encode(recovery_auth) })),
        )?)?;
        self.join_account(&username, opened, &recovery_vault_key)?;
        let recovery = self.set_credentials(new_password, true)?;
        self.set_status(format!("Compte « {username} » retrouvé : nouveau mot de passe enregistré"));
        Ok(recovery.unwrap_or_default())
    }

    /// Nouveau mot de passe (et nouvelle clé de secours si `new_recovery`), depuis cet appareil.
    fn set_credentials(&self, password: &str, new_recovery: bool) -> Result<Option<String>> {
        let keys = lock(&self.inner.account).clone().ok_or_else(|| anyhow!("pas de compte sur cet appareil"))?;
        let salt: [u8; 16] = random();
        let (auth, vault_key) = derive(password, &salt)?;
        let mut body = serde_json::json!({
            "salt": B64.encode(salt),
            "authKey": B64.encode(auth),
            "vault": B64.encode(seal_vault(&vault_key, &keys)?),
        });
        let recovery = new_recovery.then(new_recovery_key);
        if let Some(recovery) = &recovery {
            let (recovery_auth, recovery_vault_key) = recovery_keys(&parse_recovery_key(recovery)?);
            body["recoveryAuth"] = B64.encode(recovery_auth).into();
            body["recoveryVault"] = B64.encode(seal_vault(&recovery_vault_key, &keys)?).into();
        }
        self.account_call("PUT", &format!("/v1/accounts/{}/credentials", keys.username), Some(body))?;
        Ok(recovery)
    }

    pub fn change_password(&self, new_password: &str) -> Result<()> {
        if new_password.chars().count() < MIN_PASSWORD {
            bail!("mot de passe : {MIN_PASSWORD} caractères au moins");
        }
        self.set_credentials(new_password, false)?;
        self.set_status("Mot de passe du compte changé");
        Ok(())
    }

    /// Nouvelle clé de secours (l'ancienne ne sert plus) ; le mot de passe ne change pas.
    pub fn new_recovery(&self, password: &str) -> Result<String> {
        let recovery = self.set_credentials(password, true)?.unwrap_or_default();
        self.set_status("Nouvelle clé de secours créée");
        Ok(recovery)
    }

    /// Connexion / création de compte via OAuth2 Discord (ouvre le navigateur et attend la
    /// confirmation du serveur).
    pub fn login_with_discord(&self) -> Result<()> {
        let started = self.account_call("POST", "/v1/auth/discord/start", Some(serde_json::json!({})))?;
        let auth_url = started["url"].as_str().ok_or_else(|| anyhow!("URL Discord absente"))?.to_string();
        let state = started["state"].as_str().ok_or_else(|| anyhow!("état OAuth absent"))?.to_string();
        open_browser(&auth_url)?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(300);
        loop {
            if std::time::Instant::now() >= deadline {
                bail!("délai dépassé : relancez la connexion avec Discord");
            }
            std::thread::sleep(std::time::Duration::from_millis(1500));
            let resp = self.account_call("GET", &format!("/v1/auth/discord/status?state={state}"), None)?;
            match resp["status"].as_str() {
                Some("pending") => continue,
                Some("error") => {
                    bail!("{}", resp["error"].as_str().unwrap_or("connexion Discord refusée"));
                }
                Some("ready") => {
                    let info = &resp["account"];
                    let discord_id = info["discordId"].as_str().ok_or_else(|| anyhow!("identifiant Discord absent"))?.to_string();
                    let raw_user = info["username"].as_str().unwrap_or("discord");
                    let display_name = info["displayName"].as_str().unwrap_or(raw_user).to_string();
                    let avatar_url = info["avatarUrl"].as_str().filter(|s| !s.is_empty()).map(str::to_string);
                    let devices: Vec<AccountDevice> = if let Some(arr) = info["deviceDetails"].as_array() {
                        arr.iter()
                            .filter_map(|v| {
                                let id = v["id"].as_str()?.to_string();
                                let public_key = v["publicKey"].as_str().unwrap_or("").to_string();
                                let name = v["name"].as_str().filter(|s| !s.is_empty()).unwrap_or(&id).to_string();
                                Some(AccountDevice { id, public_key, name })
                            })
                            .collect()
                    } else {
                        info["devices"]
                            .as_array()
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|v| v.as_str())
                                    .map(|id| AccountDevice { id: id.to_string(), public_key: String::new(), name: id.to_string() })
                                    .collect()
                            })
                            .unwrap_or_else(|| vec![self.this_device()])
                    };
                    let mut keys = AccountKeys::generate(&normalize_username(raw_user));
                    keys.discord_id = Some(discord_id);
                    keys.display_name = Some(display_name.clone());
                    keys.avatar_url = avatar_url;
                    *lock(&self.inner.account_devices) = devices;
                    self.save_account(&keys)?;
                    self.inner.force_network_sync.store(true, std::sync::atomic::Ordering::SeqCst);
                    self.set_status(format!("Connecté avec Discord ({display_name})"));
                    return Ok(());
                }
                other => bail!("réponse OAuth inattendue ({other:?})"),
            }
        }
    }

    /// Déconnecte cet appareil du compte : il est retiré de la liste signée, et ses clés du
    /// compte sont oubliées. Refusé pour le dernier appareil (le compte ne s'ouvrirait plus
    /// qu'avec le mot de passe ou la clé de secours : c'est voulu, mais on prévient).
    pub fn logout_account(&self, even_if_last: bool) -> Result<()> {
        let keys = lock(&self.inner.account).clone().ok_or_else(|| anyhow!("pas de compte sur cet appareil"))?;
        if keys.discord_id.is_some() {
            let _ = self.account_call("POST", "/v1/auth/discord/logout", Some(serde_json::json!({})));
            self.inner.store.remove(ACCOUNT_FILE);
            *lock(&self.inner.account) = None;
            lock(&self.inner.account_devices).clear();
            *lock(&self.inner.social) = crate::social::SocialState::default();
            lock(&self.inner.direct_candidates).clear();
            self.inner.touch();
            self.set_status(format!("Appareil déconnecté du compte Discord « {} »", keys.display_name.as_deref().unwrap_or(&keys.username)));
            return Ok(());
        }
        let found = self.account_call("GET", &format!("/v1/accounts/{}", keys.username), None)?;
        let signed: SignedDevices = serde_json::from_value(found["devices"].clone())?;
        let mut list = verify_devices(&signed, found["signKey"].as_str().unwrap_or(""), &keys.username)?;
        let me = self.this_device();
        list.devices.retain(|d| d.id != me.id);
        if list.devices.is_empty() && !even_if_last {
            bail!("c'est le dernier appareil du compte : il ne s'ouvrira plus qu'avec le mot de passe ou la clé de secours");
        }
        if !list.devices.is_empty() {
            list.version += 1;
            self.account_call("PUT", &format!("/v1/accounts/{}/devices", keys.username), Some(serde_json::to_value(sign_devices(&keys.signing()?, &list)?)?))?;
        }
        self.inner.store.remove(ACCOUNT_FILE);
        *lock(&self.inner.account) = None;
        lock(&self.inner.account_devices).clear();
        self.inner.touch();
        self.set_status(format!("Appareil déconnecté du compte « {} »", keys.username));
        Ok(())
    }
}

fn open_browser(url: &str) -> Result<()> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(0x0800_0000)
            .spawn()
            .context("ouverture du navigateur")?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(url).spawn().context("ouverture du navigateur")?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(url).spawn().context("ouverture du navigateur")?;
        Ok(())
    }
}

fn absolutize_relay_url(relay_url: &str, raw: &str) -> String {
    if raw.starts_with("/v1/") {
        format!("{}{}", relay_url.trim_end_matches('/'), raw)
    } else {
        raw.to_string()
    }
}

fn resolve_profile_urls(relay_url: &str, mut value: serde_json::Value) -> serde_json::Value {
    if let Some(obj) = value.as_object_mut() {
        for key in ["avatarUrl", "discordAvatarUrl", "bannerUrl"] {
            if let Some(s) = obj.get(key).and_then(|v| v.as_str()).map(str::to_string) {
                if !s.is_empty() {
                    obj.insert(key.to_string(), serde_json::Value::String(absolutize_relay_url(relay_url, &s)));
                }
            }
        }
    }
    value
}

fn profile_error(status: u16, body: &[u8]) -> anyhow::Error {
    if status == 404 {
        return anyhow!("Le serveur relais n'est pas encore à jour (redéployez-le sur Dokploy pour activer la sauvegarde du profil).");
    }
    let value: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let msg = value["error"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| format!("erreur serveur ({status})"));
    anyhow!("{msg}")
}

fn guess_profile_mime(bytes: &[u8]) -> Result<&'static str> {
    if bytes.len() >= 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("image/png")
    } else if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Ok("image/jpeg")
    } else if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        Ok("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Ok("image/webp")
    } else {
        bail!("format d'image non reconnu (PNG, JPEG, GIF ou WebP)")
    }
}

impl Engine {
    fn sync_local_account_from_profile(&self, value: &serde_json::Value) {
        let Some(mut keys) = lock(&self.inner.account).clone() else { return };
        let mut changed = false;
        if let Some(name) = value["displayName"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            if keys.display_name.as_deref() != Some(name) {
                keys.display_name = Some(name.to_string());
                changed = true;
            }
        }
        if let Some(avatar) = value["avatarUrl"].as_str() {
            let next = (!avatar.trim().is_empty()).then(|| avatar.to_string());
            if keys.avatar_url != next {
                keys.avatar_url = next;
                changed = true;
            }
        }
        if changed {
            let _ = self.save_account(&keys);
        }
    }

    /// Lit le profil complet d'un autre compte depuis le serveur relais.
    pub fn fetch_user_profile(&self, user_id: &str) -> Result<serde_json::Value> {
        let url = self.relay_url()?;
        let safe: String = user_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if safe.is_empty() {
            bail!("identifiant invalide");
        }
        let path = format!("/v1/users/{safe}/profile");
        let response = self.inner.relay_call(&url, "GET", &path, None, 30)?;
        if response.status != 200 {
            return Err(profile_error(response.status, &response.body));
        }
        let value: serde_json::Value = serde_json::from_slice(&response.body).context("profil serveur illisible")?;
        Ok(resolve_profile_urls(&url, value))
    }

    /// Lit le profil complet depuis le serveur relais.
    pub fn fetch_server_profile(&self) -> Result<serde_json::Value> {
        let url = self.relay_url()?;
        let response = self.inner.relay_call(&url, "GET", "/v1/profile/me", None, 30)?;
        if response.status != 200 {
            return Err(profile_error(response.status, &response.body));
        }
        let value: serde_json::Value = serde_json::from_slice(&response.body).context("profil serveur illisible")?;
        let value = resolve_profile_urls(&url, value);
        self.sync_local_account_from_profile(&value);
        Ok(value)
    }

    /// Enregistre les champs du profil sur le serveur relais.
    pub fn update_server_profile(&self, patch: serde_json::Value) -> Result<serde_json::Value> {
        let url = self.relay_url()?;
        let text = patch.to_string();
        let response = self.inner.relay_call(
            &url,
            "PUT",
            "/v1/profile/me",
            Some((text.as_bytes(), "application/json")),
            30,
        )?;
        if response.status != 200 {
            return Err(profile_error(response.status, &response.body));
        }
        let value: serde_json::Value = serde_json::from_slice(&response.body).context("profil serveur illisible")?;
        let value = resolve_profile_urls(&url, value);
        self.sync_local_account_from_profile(&value);
        Ok(value)
    }

    /// Importe une image déjà recadrée (octets bruts) sur le serveur relais.
    pub fn upload_server_profile_media_bytes(&self, kind: &str, bytes: &[u8]) -> Result<serde_json::Value> {
        if !matches!(kind, "avatar" | "banner") {
            bail!("type de média invalide");
        }
        if bytes.is_empty() {
            bail!("image vide");
        }
        if bytes.len() > 6 * 1024 * 1024 {
            bail!("image trop lourde (6 Mo maximum)");
        }
        let mime = guess_profile_mime(bytes)?;
        let url = self.relay_url()?;
        let response = self.inner.relay_call(
            &url,
            "POST",
            &format!("/v1/profile/me/media/{kind}"),
            Some((bytes, mime)),
            60,
        )?;
        if response.status != 200 {
            return Err(profile_error(response.status, &response.body));
        }
        let value: serde_json::Value = serde_json::from_slice(&response.body).context("profil serveur illisible")?;
        let value = resolve_profile_urls(&url, value);
        self.sync_local_account_from_profile(&value);
        Ok(value)
    }

    /// Importe une image locale (avatar ou bannière) directement sur le serveur relais.
    pub fn upload_server_profile_media(&self, kind: &str, path: &std::path::Path) -> Result<serde_json::Value> {
        if !matches!(kind, "avatar" | "banner") {
            bail!("type de média invalide");
        }
        let bytes = std::fs::read(path).with_context(|| format!("impossible de lire {}", path.display()))?;
        if bytes.len() > 6 * 1024 * 1024 {
            bail!("image trop lourde (6 Mo maximum)");
        }
        let mime = guess_profile_mime(&bytes)?;
        let url = self.relay_url()?;
        let response = self.inner.relay_call(
            &url,
            "POST",
            &format!("/v1/profile/me/media/{kind}"),
            Some((&bytes, mime)),
            60,
        )?;
        if response.status != 200 {
            return Err(profile_error(response.status, &response.body));
        }
        let value: serde_json::Value = serde_json::from_slice(&response.body).context("profil serveur illisible")?;
        let value = resolve_profile_urls(&url, value);
        self.sync_local_account_from_profile(&value);
        Ok(value)
    }

    /// Retire l'avatar personnalisé ou la bannière sur le serveur relais.
    pub fn delete_server_profile_media(&self, kind: &str) -> Result<serde_json::Value> {
        if !matches!(kind, "avatar" | "banner") {
            bail!("type de média invalide");
        }
        let url = self.relay_url()?;
        let response = self.inner.relay_call(
            &url,
            "DELETE",
            &format!("/v1/profile/me/media/{kind}"),
            None,
            30,
        )?;
        if response.status != 200 {
            return Err(profile_error(response.status, &response.body));
        }
        let value: serde_json::Value = serde_json::from_slice(&response.body).context("profil serveur illisible")?;
        let value = resolve_profile_urls(&url, value);
        self.sync_local_account_from_profile(&value);
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_keys_round_trip_and_tolerate_typos() {
        let key = new_recovery_key();
        assert_eq!(key.len(), 32 + 7);
        let bytes = parse_recovery_key(&key).unwrap();
        assert_eq!(parse_recovery_key(&key.to_lowercase().replace('-', " ")).unwrap(), bytes);
        assert!(parse_recovery_key("ABCD").is_err());
    }

    #[test]
    fn vault_opens_only_with_its_key_and_username() {
        let keys = AccountKeys::generate("lea");
        let (_, key) = derive("correct horse battery staple", b"0123456789abcdef").unwrap();
        let sealed = seal_vault(&key, &keys).unwrap();
        assert_eq!(open_vault(&key, "lea", &sealed).unwrap().sign_secret, keys.sign_secret);
        let (_, wrong) = derive("mauvais mot de passe", b"0123456789abcdef").unwrap();
        assert!(open_vault(&wrong, "lea", &sealed).is_err());
        assert!(open_vault(&key, "max", &sealed).is_err(), "le pseudo est authentifié avec le coffre");
    }

    #[test]
    fn device_lists_are_verified() {
        let keys = AccountKeys::generate("lea");
        let signing = keys.signing().unwrap();
        let list = DeviceList { username: "lea".into(), version: 3, devices: vec![] };
        let signed = sign_devices(&signing, &list).unwrap();
        let public = B64.encode(signing.verifying_key().as_bytes());
        assert_eq!(verify_devices(&signed, &public, "lea").unwrap(), list);
        assert!(verify_devices(&signed, &public, "max").is_err());
        let other = B64.encode(AccountKeys::generate("x").signing().unwrap().verifying_key().as_bytes());
        assert!(verify_devices(&signed, &other, "lea").is_err());
    }
}

//! Tests d'intégration : recherche d'utilisateurs, demandes d'ami (auto-acceptation mutuelle,
//! acceptation/retrait), et échange automatique des adresses locales (accélération LAN) limité
//! aux comptes amis et aux appareils d'un même compte.

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use crypto_box::{
    aead::{Aead, OsRng},
    Nonce, PublicKey, SalsaBox, SecretKey,
};
use magicplus_relais::{proof_plaintext, router, Relay};
use rusqlite::params;
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;

async fn send(
    app: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        builder = builder.header("authorization", format!("Bearer {t}"));
    }
    for (k, v) in extra_headers {
        builder = builder.header(*k, *v);
    }
    let req = match body {
        Some(v) => builder
            .header("content-type", "application/json")
            .body(Body::from(v.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let parsed = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, parsed)
}

async fn login_device(app: &axum::Router, server_key: &PublicKey, id: &str) -> String {
    let secret = SecretKey::generate(&mut OsRng);
    let (status, chal) = send(app, Method::POST, "/v1/auth/challenge", None, &[], Some(json!({ "deviceId": id }))).await;
    assert_eq!(status, StatusCode::OK);
    let encoded_chal = chal["challenge"].as_str().unwrap();
    let raw_chal = B64.decode(encoded_chal).unwrap();
    let nonce = Nonce::from([7_u8; 24]);
    let proof = SalsaBox::new(server_key, &secret).encrypt(&nonce, proof_plaintext(&raw_chal, id).as_slice()).unwrap();
    let (status, sess) = send(
        app,
        Method::POST,
        "/v1/auth/session",
        None,
        &[],
        Some(json!({
            "deviceId": id,
            "publicKey": B64.encode(secret.public_key().as_bytes()),
            "challenge": encoded_chal,
            "nonce": B64.encode(nonce),
            "proof": B64.encode(proof),
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    sess["token"].as_str().unwrap().to_string()
}

fn link_discord_user(dir: &std::path::Path, discord_id: &str, username: &str, display_name: &str, device_id: &str) {
    let db = rusqlite::Connection::open(dir.join("relais.db")).unwrap();
    let now = 1_700_000_000_000_i64;
    db.execute(
        "INSERT OR IGNORE INTO discord_accounts (discord_id, username, display_name, avatar_url, created, last_login)
         VALUES (?1, ?2, ?3, '', ?4, ?4)",
        params![discord_id, username, display_name, now],
    )
    .unwrap();
    db.execute(
        "INSERT OR REPLACE INTO discord_account_devices (device, discord_id, linked_at) VALUES (?1, ?2, ?3)",
        params![device_id, discord_id, now],
    )
    .unwrap();
}

#[tokio::test]
async fn social_friends_and_lan_endpoints_are_scoped_to_friends() {
    let temp = std::env::temp_dir().join(format!("magicplus-social-test-{}", rand::random::<u64>()));
    let relay = Relay::open(&temp).unwrap();
    let server_key = relay.public_key();
    let app = router(Arc::clone(&relay));

    let alice_tok = login_device(&app, &server_key, "alice-pc").await;
    let alice_laptop = login_device(&app, &server_key, "alice-laptop").await;
    let bob_tok = login_device(&app, &server_key, "bob-pc").await;
    let eve_tok = login_device(&app, &server_key, "eve-pc").await;

    link_discord_user(&temp, "1001", "alice", "Alice Martin", "alice-pc");
    link_discord_user(&temp, "1001", "alice", "Alice Martin", "alice-laptop");
    link_discord_user(&temp, "1002", "bob", "Bob Dupont", "bob-pc");
    link_discord_user(&temp, "1003", "eve", "Eve Durand", "eve-pc");

    // Chaque appareil déclare ses adresses locales (Alice & Bob partagent la même IP publique).
    let (st, _) = send(
        &app,
        Method::POST,
        "/v1/network/endpoints",
        Some(&alice_tok),
        &[("cf-connecting-ip", "203.0.113.10")],
        Some(json!({ "name": "PC Alice", "platform": "windows", "ips": ["192.168.1.10"], "tcpPort": 45455, "discoveryPort": 45454 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let _ = send(
        &app,
        Method::POST,
        "/v1/network/endpoints",
        Some(&alice_laptop),
        &[("cf-connecting-ip", "203.0.113.10")],
        Some(json!({ "name": "Laptop Alice", "platform": "macos", "ips": ["192.168.1.11"], "tcpPort": 45455, "discoveryPort": 45454 })),
    )
    .await;
    let _ = send(
        &app,
        Method::POST,
        "/v1/network/endpoints",
        Some(&bob_tok),
        &[("cf-connecting-ip", "203.0.113.10")],
        Some(json!({ "name": "PC Bob", "platform": "windows", "ips": ["192.168.1.20"], "tcpPort": 45455, "discoveryPort": 45454 })),
    )
    .await;
    let _ = send(
        &app,
        Method::POST,
        "/v1/network/endpoints",
        Some(&eve_tok),
        &[("cf-connecting-ip", "198.51.100.7")],
        Some(json!({ "name": "PC Eve", "platform": "linux", "ips": ["10.0.0.9"], "tcpPort": 45455, "discoveryPort": 45454 })),
    )
    .await;

    // Avant d'être amis, Alice ne voit que son propre laptop dans /v1/network/peers.
    let (st, peers) = send(&app, Method::GET, "/v1/network/peers", Some(&alice_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    let ids: Vec<&str> = peers["peers"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec!["alice-laptop"]);

    // Recherche : Alice trouve Bob sans exposer ses IP privées.
    let (st, found) = send(&app, Method::GET, "/v1/users/search?q=bob", Some(&alice_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    let users = found["users"].as_array().unwrap();
    assert_eq!(users.len(), 1);
    assert_eq!(users[0]["username"], "bob");
    assert_eq!(users[0]["relation"], "none");
    assert!(users[0]["devices"][0]["ips"].as_array().unwrap().is_empty());

    // Alice envoie une demande d'ami à Bob.
    let (st, req) = send(&app, Method::POST, "/v1/friends/request", Some(&alice_tok), &[], Some(json!({ "target": "bob" }))).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(req["status"], "pending");

    // Bob voit la demande entrante et l'accepte.
    let (st, bob_list) = send(&app, Method::GET, "/v1/friends", Some(&bob_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(bob_list["incoming"].as_array().unwrap().len(), 1);
    let (st, ans) = send(&app, Method::POST, "/v1/friends/answer", Some(&bob_tok), &[], Some(json!({ "userId": "1001", "accept": true }))).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ans["status"], "accepted");

    // Une fois amis, Alice et Bob voient mutuellement leurs IP locales et sameNetwork=true, mais PAS Eve.
    let (st, alice_friends) = send(&app, Method::GET, "/v1/friends", Some(&alice_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    let bob_view = &alice_friends["friends"][0];
    assert_eq!(bob_view["username"], "bob");
    assert_eq!(bob_view["devices"][0]["ips"][0], "192.168.1.20");
    assert_eq!(bob_view["devices"][0]["sameNetwork"], true);

    let (_, peers_after) = send(&app, Method::GET, "/v1/network/peers", Some(&alice_tok), &[], None).await;
    let peer_ids: Vec<&str> = peers_after["peers"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert!(peer_ids.contains(&"alice-laptop"));
    assert!(peer_ids.contains(&"bob-pc"));
    assert!(!peer_ids.contains(&"eve-pc"));

    // Suppression de l'ami : les IP locales ne sont plus visibles.
    let (st, _) = send(&app, Method::DELETE, "/v1/friends/1002", Some(&alice_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    let (_, peers_removed) = send(&app, Method::GET, "/v1/network/peers", Some(&alice_tok), &[], None).await;
    let peer_ids: Vec<&str> = peers_removed["peers"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert!(!peer_ids.contains(&"bob-pc"));

    let _ = std::fs::remove_dir_all(&temp);
}

#[tokio::test]
async fn friends_long_poll_wakes_immediately_on_request_and_accept() {
    let temp = std::env::temp_dir().join(format!("mp-social-lp-{}", rand::random::<u64>()));
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(&temp).unwrap();
    let relay = Relay::open(&temp).unwrap();
    let server_key = relay.public_key();
    let app = router(Arc::clone(&relay));

    let alice_tok = login_device(&app, &server_key, "alice-lp").await;
    let bob_tok = login_device(&app, &server_key, "bob-lp").await;
    link_discord_user(&temp, "2001", "alice", "Alice", "alice-lp");
    link_discord_user(&temp, "2002", "bob", "Bob", "bob-lp");

    let (st, bob_init) = send(&app, Method::GET, "/v1/friends", Some(&bob_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(bob_init["changed"], true);
    let bob_rev = bob_init["rev"].as_u64().unwrap();

    // Long-poll de Bob en attente d'une demande d'ami (timeout 5 s).
    let app_bob = app.clone();
    let bob_tok_clone = bob_tok.clone();
    let start_req = std::time::Instant::now();
    let bob_wait = tokio::spawn(async move {
        let uri = format!("/v1/friends?since={bob_rev}&wait=5");
        send(&app_bob, Method::GET, &uri, Some(&bob_tok_clone), &[], None).await
    });
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;

    let (st, _) = send(&app, Method::POST, "/v1/friends/request", Some(&alice_tok), &[], Some(json!({ "target": "bob" }))).await;
    assert_eq!(st, StatusCode::OK);

    let (st, bob_event) = bob_wait.await.unwrap();
    let req_elapsed = start_req.elapsed();
    assert_eq!(st, StatusCode::OK);
    assert_eq!(bob_event["changed"], true);
    assert_eq!(bob_event["incoming"].as_array().unwrap().len(), 1);
    let bob_rev2 = bob_event["rev"].as_u64().unwrap();
    assert_ne!(bob_rev2, bob_rev);
    assert!(req_elapsed < std::time::Duration::from_millis(1500), "réveil trop lent : {req_elapsed:?}");

    // Long-poll d'Alice en attente de l'acceptation de Bob.
    let (st, alice_init) = send(&app, Method::GET, "/v1/friends", Some(&alice_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    let alice_rev = alice_init["rev"].as_u64().unwrap();
    let app_alice = app.clone();
    let alice_tok_clone = alice_tok.clone();
    let start_acc = std::time::Instant::now();
    let alice_wait = tokio::spawn(async move {
        let uri = format!("/v1/friends?since={alice_rev}&wait=5");
        send(&app_alice, Method::GET, &uri, Some(&alice_tok_clone), &[], None).await
    });
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;

    let (st, _) = send(&app, Method::POST, "/v1/friends/answer", Some(&bob_tok), &[], Some(json!({ "userId": "2001", "accept": true }))).await;
    assert_eq!(st, StatusCode::OK);

    let (st, alice_event) = alice_wait.await.unwrap();
    let acc_elapsed = start_acc.elapsed();
    assert_eq!(st, StatusCode::OK);
    assert_eq!(alice_event["changed"], true);
    assert_eq!(alice_event["friends"].as_array().unwrap().len(), 1);
    assert!(acc_elapsed < std::time::Duration::from_millis(1500), "réveil acceptation trop lent : {acc_elapsed:?}");

    // Sans changement, wait=1 retourne changed=false avec la même révision.
    let alice_rev2 = alice_event["rev"].as_u64().unwrap();
    let uri = format!("/v1/friends?since={alice_rev2}&wait=1");
    let (st, noop) = send(&app, Method::GET, &uri, Some(&alice_tok), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(noop["changed"], false);
    assert_eq!(noop["rev"].as_u64().unwrap(), alice_rev2);

    let _ = std::fs::remove_dir_all(&temp);
}

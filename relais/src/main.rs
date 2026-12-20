//! Relais MagicPlus. Écoute en local seulement (Cloudflare Tunnel / Traefik le relie à Internet).
//!
//! Variables d'environnement :
//! - `MAGICPLUS_RELAIS_DATA` : dossier des données locales (clé du relais, blobs si sans S3, SQLite si sans PostgreSQL).
//! - `DATABASE_URL` (ou `MAGICPLUS_RELAIS_DATABASE_URL`) : URL PostgreSQL (`postgres://...`). Si absente, fallback SQLite local.
//! - `MAGICPLUS_RELAIS_DB_MAX_CONNS` : taille maximale du pool PostgreSQL (défaut `16`).
//! - `REDIS_URL` (ou `MAGICPLUS_RELAIS_REDIS_URL`) : URL Redis (`redis://...`). Si absente, fallback mémoire locale.
//! - `MAGICPLUS_RELAIS_BIND` : adresse d'écoute (défaut `127.0.0.1:8787`).
//! - `MAGICPLUS_RELAIS_MESSAGE_DAYS` / `MAGICPLUS_RELAIS_BLOB_DAYS` : rétention en jours (`0` = indéterminée).
//! - `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`,
//!   `S3_FORCE_PATH_STYLE` : stockage objet chiffré compatible S3 (Garage, MinIO, R2).

use std::{net::SocketAddr, path::PathBuf, time::Duration};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,tower_http=warn".into()))
        .init();
    let dir = PathBuf::from(std::env::var("MAGICPLUS_RELAIS_DATA").unwrap_or_else(|_| "/srv/magicplus/data".into()));
    let bind: SocketAddr = std::env::var("MAGICPLUS_RELAIS_BIND").unwrap_or_else(|_| "127.0.0.1:8787".into()).parse()?;
    let config = magicplus_relais::RelayConfig::from_env();
    let relay = magicplus_relais::Relay::open_with_config_async(&dir, config).await?;
    tracing::info!(
        "relais MagicPlus {} sur {bind}, base={}, cache={}, stockage={}, dossier={}{}",
        magicplus_relais::VERSION,
        relay.database_kind(),
        relay.cache_kind(),
        relay.storage_kind(),
        dir.display(),
        relay.s3_bucket().map(|b| format!(" (bucket={b})")).unwrap_or_default()
    );

    let cleaner = relay.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(3600));
        loop {
            tick.tick().await;
            if let Err(error) = cleaner.cleanup().await {
                tracing::warn!("ménage : {error}");
            }
        }
    });

    let app = magicplus_relais::router(relay).layer(tower_http::trace::TraceLayer::new_for_http());
    let listener = tokio::net::TcpListener::bind(bind).await?;
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

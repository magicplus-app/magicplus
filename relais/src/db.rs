//! Couche de base de données du relais MagicPlus.
//!
//! - En production (`DATABASE_URL` ou `MAGICPLUS_RELAIS_DATABASE_URL` défini) :
//!   **PostgreSQL** via `sqlx::PgPool` (asynchrone, pool de connexions, prêt pour le scale horizontal).
//! - En développement / tests locaux (sans `DATABASE_URL`) :
//!   **SQLite** en mode WAL (fallback transparent pour `spawn_local` et les tests sans serveur).

use rusqlite::{
    types::{ToSql, Value as SqliteValue, ValueRef},
    Connection,
};
use sqlx::{
    postgres::{PgPoolOptions, PgRow},
    Column, PgPool, Row, TypeInfo,
};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};

#[derive(Debug, Clone)]
pub enum DbVal {
    Text(String),
    OptText(Option<String>),
    Int(i64),
    OptInt(Option<i64>),
    Bytes(Vec<u8>),
}

impl From<String> for DbVal {
    fn from(v: String) -> Self {
        Self::Text(v)
    }
}
impl From<&str> for DbVal {
    fn from(v: &str) -> Self {
        Self::Text(v.to_string())
    }
}
impl From<Option<String>> for DbVal {
    fn from(v: Option<String>) -> Self {
        Self::OptText(v)
    }
}
impl From<i64> for DbVal {
    fn from(v: i64) -> Self {
        Self::Int(v)
    }
}
impl From<u64> for DbVal {
    fn from(v: u64) -> Self {
        Self::Int(v as i64)
    }
}
impl From<usize> for DbVal {
    fn from(v: usize) -> Self {
        Self::Int(v as i64)
    }
}
impl From<Option<i64>> for DbVal {
    fn from(v: Option<i64>) -> Self {
        Self::OptInt(v)
    }
}
impl From<Vec<u8>> for DbVal {
    fn from(v: Vec<u8>) -> Self {
        Self::Bytes(v)
    }
}
impl From<&[u8]> for DbVal {
    fn from(v: &[u8]) -> Self {
        Self::Bytes(v.to_vec())
    }
}

#[derive(Debug, Clone)]
enum Cell {
    Null,
    Text(String),
    Int(i64),
    Bool(bool),
    Bytes(Vec<u8>),
}

#[derive(Debug, Clone)]
pub struct DbRow(Vec<Cell>);

impl DbRow {
    pub fn text(&self, idx: usize) -> String {
        match &self.0[idx] {
            Cell::Text(s) => s.clone(),
            Cell::Null => String::new(),
            other => panic!("colonne {idx} attendue TEXT, reçu {other:?}"),
        }
    }

    pub fn opt_text(&self, idx: usize) -> Option<String> {
        match &self.0[idx] {
            Cell::Null => None,
            Cell::Text(s) => Some(s.clone()),
            other => panic!("colonne {idx} attendue Option<TEXT>, reçu {other:?}"),
        }
    }

    pub fn int(&self, idx: usize) -> i64 {
        match &self.0[idx] {
            Cell::Int(n) => *n,
            Cell::Bool(b) => i64::from(*b),
            Cell::Null => 0,
            other => panic!("colonne {idx} attendue INT, reçu {other:?}"),
        }
    }

    pub fn opt_int(&self, idx: usize) -> Option<i64> {
        match &self.0[idx] {
            Cell::Null => None,
            Cell::Int(n) => Some(*n),
            Cell::Bool(b) => Some(i64::from(*b)),
            other => panic!("colonne {idx} attendue Option<INT>, reçu {other:?}"),
        }
    }

    pub fn bool(&self, idx: usize) -> bool {
        match &self.0[idx] {
            Cell::Bool(b) => *b,
            Cell::Int(n) => *n != 0,
            Cell::Null => false,
            other => panic!("colonne {idx} attendue BOOL, reçu {other:?}"),
        }
    }

    pub fn bytes(&self, idx: usize) -> Vec<u8> {
        match &self.0[idx] {
            Cell::Bytes(b) => b.clone(),
            Cell::Null => Vec::new(),
            other => panic!("colonne {idx} attendue BYTES, reçu {other:?}"),
        }
    }
}

/// Opération exécutée dans une transaction atomique via `Db::execute_tx`.
#[derive(Debug, Clone)]
pub struct TxStmt {
    pub sql: String,
    pub params: Vec<DbVal>,
}

impl TxStmt {
    pub fn new(sql: impl Into<String>, params: Vec<DbVal>) -> Self {
        Self { sql: sql.into(), params }
    }
}

/// Erreur métier retournée par `store_messages_tx`.
pub enum StoreMsgError {
    NotFound(String),
    Full(String),
    Db(anyhow::Error),
}

#[derive(Clone)]
pub enum Db {
    Postgres(PgPool),
    Sqlite(Arc<Mutex<Connection>>),
}

fn pg_sql(sql: &str) -> String {
    let mut out = String::with_capacity(sql.len() + 8);
    let mut chars = sql.chars().peekable();
    let mut in_quote = false;
    while let Some(c) = chars.next() {
        if c == '\'' {
            out.push('\'');
            if in_quote && chars.peek() == Some(&'\'') {
                out.push(chars.next().unwrap());
                continue;
            }
            in_quote = !in_quote;
            continue;
        }
        if !in_quote && c == '?' {
            let mut digits = String::new();
            while let Some(&d) = chars.peek() {
                if d.is_ascii_digit() {
                    digits.push(chars.next().unwrap());
                } else {
                    break;
                }
            }
            if !digits.is_empty() {
                out.push('$');
                out.push_str(&digits);
                continue;
            }
        }
        out.push(c);
    }
    out
}

fn bind_pg<'q>(
    mut q: sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>,
    params: &'q [DbVal],
) -> sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments> {
    for p in params {
        q = match p {
            DbVal::Text(s) => q.bind(s.as_str()),
            DbVal::OptText(o) => q.bind(o.as_deref()),
            DbVal::Int(n) => q.bind(*n),
            DbVal::OptInt(o) => q.bind(*o),
            DbVal::Bytes(b) => q.bind(b.as_slice()),
        };
    }
    q
}

fn read_pg_row(row: &PgRow) -> anyhow::Result<DbRow> {
    let mut cells = Vec::with_capacity(row.len());
    for col in row.columns() {
        let i = col.ordinal();
        let ty = col.type_info().name();
        let cell = match ty {
            "TEXT" | "VARCHAR" | "CHAR" | "NAME" => {
                match row.try_get::<Option<String>, _>(i)? {
                    Some(s) => Cell::Text(s),
                    None => Cell::Null,
                }
            }
            "INT8" => match row.try_get::<Option<i64>, _>(i)? {
                Some(n) => Cell::Int(n),
                None => Cell::Null,
            },
            "INT4" => match row.try_get::<Option<i32>, _>(i)? {
                Some(n) => Cell::Int(i64::from(n)),
                None => Cell::Null,
            },
            "INT2" => match row.try_get::<Option<i16>, _>(i)? {
                Some(n) => Cell::Int(i64::from(n)),
                None => Cell::Null,
            },
            "BOOL" => match row.try_get::<Option<bool>, _>(i)? {
                Some(b) => Cell::Bool(b),
                None => Cell::Null,
            },
            "BYTEA" => match row.try_get::<Option<Vec<u8>>, _>(i)? {
                Some(b) => Cell::Bytes(b),
                None => Cell::Null,
            },
            other => anyhow::bail!("type PostgreSQL non géré : {other} (colonne {})", col.name()),
        };
        cells.push(cell);
    }
    Ok(DbRow(cells))
}

fn sqlite_params(params: &[DbVal]) -> Vec<SqliteValue> {
    params
        .iter()
        .map(|p| match p {
            DbVal::Text(s) => SqliteValue::Text(s.clone()),
            DbVal::OptText(Some(s)) => SqliteValue::Text(s.clone()),
            DbVal::OptText(None) => SqliteValue::Null,
            DbVal::Int(n) => SqliteValue::Integer(*n),
            DbVal::OptInt(Some(n)) => SqliteValue::Integer(*n),
            DbVal::OptInt(None) => SqliteValue::Null,
            DbVal::Bytes(b) => SqliteValue::Blob(b.clone()),
        })
        .collect()
}

fn read_sqlite_row(row: &rusqlite::Row<'_>, count: usize) -> rusqlite::Result<DbRow> {
    let mut cells = Vec::with_capacity(count);
    for i in 0..count {
        let cell = match row.get_ref(i)? {
            ValueRef::Null => Cell::Null,
            ValueRef::Integer(n) => Cell::Int(n),
            ValueRef::Text(bytes) => Cell::Text(String::from_utf8_lossy(bytes).into_owned()),
            ValueRef::Blob(bytes) => Cell::Bytes(bytes.to_vec()),
            ValueRef::Real(r) => Cell::Int(r as i64),
        };
        cells.push(cell);
    }
    Ok(DbRow(cells))
}

fn ensure_sqlite_column(db: &Connection, table: &str, column: &str, definition: &str) -> anyhow::Result<()> {
    let mut stmt = db.prepare(&format!("PRAGMA table_info({table})"))?;
    let exists = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .filter_map(Result::ok)
        .any(|name| name == column);
    if !exists {
        db.execute(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"), [])?;
    }
    Ok(())
}

const PG_SCHEMA_STATEMENTS: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        public_key TEXT NOT NULL,
        created BIGINT NOT NULL,
        last_seen BIGINT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        platform TEXT NOT NULL DEFAULT ''
    )",
    "CREATE TABLE IF NOT EXISTS messages (
        id BIGSERIAL PRIMARY KEY,
        recipient TEXT NOT NULL,
        sender TEXT NOT NULL,
        sent_ms BIGINT NOT NULL,
        payload BYTEA NOT NULL,
        acked BIGINT NOT NULL DEFAULT 0,
        size BIGINT NOT NULL DEFAULT 0,
        s3_key TEXT
    )",
    "CREATE INDEX IF NOT EXISTS messages_recipient ON messages (recipient, id)",
    "CREATE INDEX IF NOT EXISTS messages_recipient_acked ON messages (recipient, acked, id)",
    "CREATE INDEX IF NOT EXISTS messages_sender ON messages (sender, id)",
    "CREATE TABLE IF NOT EXISTS blobs (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        size BIGINT NOT NULL,
        received BIGINT NOT NULL,
        next_part BIGINT NOT NULL,
        complete BIGINT NOT NULL,
        created BIGINT NOT NULL,
        s3_key TEXT,
        s3_upload_id TEXT
    )",
    "CREATE INDEX IF NOT EXISTS blobs_owner ON blobs (owner)",
    "CREATE TABLE IF NOT EXISTS blob_readers (
        blob TEXT NOT NULL REFERENCES blobs (id) ON DELETE CASCADE,
        device TEXT NOT NULL,
        PRIMARY KEY (blob, device)
    )",
    "CREATE TABLE IF NOT EXISTS blob_parts (
        blob TEXT NOT NULL REFERENCES blobs (id) ON DELETE CASCADE,
        part_number BIGINT NOT NULL,
        etag TEXT NOT NULL,
        PRIMARY KEY (blob, part_number)
    )",
    "CREATE TABLE IF NOT EXISTS accounts (
        username TEXT PRIMARY KEY,
        salt BYTEA NOT NULL,
        auth_hash BYTEA NOT NULL,
        recovery_hash BYTEA NOT NULL,
        account_key TEXT NOT NULL,
        sign_key TEXT NOT NULL,
        vault BYTEA NOT NULL,
        recovery_vault BYTEA NOT NULL,
        devices_doc BYTEA NOT NULL,
        devices_sig BYTEA NOT NULL,
        devices_version BIGINT NOT NULL,
        created BIGINT NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS account_devices (
        device TEXT PRIMARY KEY,
        username TEXT NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS discord_accounts (
        discord_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_url TEXT NOT NULL,
        created BIGINT NOT NULL,
        last_login BIGINT NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS discord_account_devices (
        device TEXT PRIMARY KEY,
        discord_id TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        linked_at BIGINT NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS discord_profiles (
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
        theme_angle BIGINT NOT NULL DEFAULT 135,
        avatar_media_id TEXT,
        banner_media_id TEXT,
        nameplate_id TEXT,
        avatar_decoration_id TEXT,
        profile_effect_id TEXT,
        profile_frame_id TEXT,
        updated_ms BIGINT NOT NULL DEFAULT 0
    )",
    "ALTER TABLE discord_profiles ADD COLUMN IF NOT EXISTS name_effect TEXT NOT NULL DEFAULT 'solid'",
    "ALTER TABLE discord_profiles ADD COLUMN IF NOT EXISTS name_color_end TEXT",
    "ALTER TABLE discord_profiles ADD COLUMN IF NOT EXISTS theme_angle BIGINT NOT NULL DEFAULT 135",
    "CREATE TABLE IF NOT EXISTS profile_media (
        id TEXT PRIMARY KEY,
        discord_id TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('avatar', 'banner')),
        content_type TEXT NOT NULL,
        size BIGINT NOT NULL,
        s3_key TEXT,
        created_ms BIGINT NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS profile_media_owner ON profile_media (discord_id, kind)",
    "CREATE TABLE IF NOT EXISTS device_endpoints (
        device TEXT PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
        ips_json TEXT NOT NULL DEFAULT '[]',
        tcp_port BIGINT NOT NULL DEFAULT 0,
        discovery_port BIGINT NOT NULL DEFAULT 0,
        public_ip TEXT NOT NULL DEFAULT '',
        network_sig TEXT NOT NULL DEFAULT '',
        updated_ms BIGINT NOT NULL DEFAULT 0
    )",
    "CREATE TABLE IF NOT EXISTS user_friends (
        user_a TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        user_b TEXT NOT NULL REFERENCES discord_accounts (discord_id) ON DELETE CASCADE,
        requested_by TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
        updated_ms BIGINT NOT NULL,
        PRIMARY KEY (user_a, user_b)
    )",
    "CREATE INDEX IF NOT EXISTS user_friends_b ON user_friends (user_b, status)",
    "ALTER TABLE accounts ADD COLUMN IF NOT EXISTS user_id TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS accounts_user_id ON accounts (user_id)",
    "ALTER TABLE discord_accounts ADD COLUMN IF NOT EXISTS user_id TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS discord_accounts_user_id ON discord_accounts (user_id)",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS snowflake_id TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS messages_snowflake_id ON messages (snowflake_id)",
    "ALTER TABLE profile_media ADD COLUMN IF NOT EXISTS snowflake_id TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS profile_media_snowflake_id ON profile_media (snowflake_id)",
    "ALTER TABLE profile_media ADD COLUMN IF NOT EXISTS cdn_url TEXT",
];

impl Db {
    pub async fn connect_postgres(url: &str, max_conns: u32) -> anyhow::Result<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(max_conns.max(1))
            .acquire_timeout(std::time::Duration::from_secs(15))
            .connect(url)
            .await?;
        for stmt in PG_SCHEMA_STATEMENTS {
            sqlx::query(stmt).execute(&pool).await?;
        }
        Ok(Self::Postgres(pool))
    }

    pub fn open_sqlite(path: &Path) -> anyhow::Result<Self> {
        let db = Connection::open(path)?;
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
        ensure_sqlite_column(&db, "messages", "acked", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_sqlite_column(&db, "messages", "size", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_sqlite_column(&db, "messages", "s3_key", "TEXT")?;
        ensure_sqlite_column(&db, "blobs", "s3_key", "TEXT")?;
        ensure_sqlite_column(&db, "blobs", "s3_upload_id", "TEXT")?;
        ensure_sqlite_column(&db, "devices", "name", "TEXT NOT NULL DEFAULT ''")?;
        ensure_sqlite_column(&db, "devices", "platform", "TEXT NOT NULL DEFAULT ''")?;
        db.execute_batch(
            "CREATE INDEX IF NOT EXISTS messages_recipient_acked ON messages (recipient, acked, id);
             CREATE INDEX IF NOT EXISTS messages_sender ON messages (sender, id);",
        )?;
        db.execute_batch(crate::accounts::SCHEMA)?;
        db.execute_batch(crate::discord::SCHEMA)?;
        db.execute_batch(crate::profile::SCHEMA)?;
        ensure_sqlite_column(&db, "discord_profiles", "name_effect", "TEXT NOT NULL DEFAULT 'solid'")?;
        ensure_sqlite_column(&db, "discord_profiles", "name_color_end", "TEXT")?;
        ensure_sqlite_column(&db, "discord_profiles", "theme_angle", "INTEGER NOT NULL DEFAULT 135")?;
        db.execute_batch(crate::social::SCHEMA)?;
        ensure_sqlite_column(&db, "accounts", "user_id", "TEXT")?;
        ensure_sqlite_column(&db, "discord_accounts", "user_id", "TEXT")?;
        ensure_sqlite_column(&db, "messages", "snowflake_id", "TEXT")?;
        ensure_sqlite_column(&db, "profile_media", "snowflake_id", "TEXT")?;
        ensure_sqlite_column(&db, "profile_media", "cdn_url", "TEXT")?;
        db.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS accounts_user_id ON accounts (user_id);
             CREATE UNIQUE INDEX IF NOT EXISTS discord_accounts_user_id ON discord_accounts (user_id);
             CREATE UNIQUE INDEX IF NOT EXISTS messages_snowflake_id ON messages (snowflake_id);
             CREATE UNIQUE INDEX IF NOT EXISTS profile_media_snowflake_id ON profile_media (snowflake_id);",
        )?;
        backfill_sqlite_snowflakes(&db)?;
        Ok(Self::Sqlite(Arc::new(Mutex::new(db))))
    }

    pub fn is_postgres(&self) -> bool {
        matches!(self, Self::Postgres(_))
    }

    /// Attribue un identifiant Snowflake unique (horodaté selon la date d'origine) aux lignes
    /// existantes des comptes, messages et médias qui n'en possèdent pas encore.
    pub async fn backfill_snowflakes(&self) -> anyhow::Result<()> {
        let specs = [
            ("discord_accounts", "discord_id", "user_id", "created"),
            ("accounts", "username", "user_id", "created"),
            ("profile_media", "id", "snowflake_id", "created_ms"),
        ];
        for (table, pk, target, ts_col) in specs {
            let rows = self
                .query_all(
                    &format!("SELECT {pk}, {ts_col} FROM {table} WHERE {target} IS NULL OR {target} = '' ORDER BY {ts_col}, {pk}"),
                    &[],
                )
                .await?;
            for (seq, row) in rows.into_iter().enumerate() {
                let ts = row.int(1) + (seq as i64 / 4096);
                let sf = crate::snowflake::id_for_timestamp_string(ts, seq as i64);
                self.execute(
                    &format!("UPDATE {table} SET {target} = ?1 WHERE {pk} = ?2"),
                    &[DbVal::from(sf), DbVal::from(row.text(0))],
                )
                .await?;
            }
        }
        let msg_rows = self
            .query_all(
                "SELECT id, sent_ms FROM messages WHERE snowflake_id IS NULL OR snowflake_id = '' ORDER BY id",
                &[],
            )
            .await?;
        for (seq, row) in msg_rows.into_iter().enumerate() {
            let ts = row.int(1) + (seq as i64 / 4096);
            let sf = crate::snowflake::id_for_timestamp_string(ts, seq as i64);
            self.execute(
                "UPDATE messages SET snowflake_id = ?1 WHERE id = ?2",
                &[DbVal::from(sf), DbVal::from(row.int(0))],
            )
            .await?;
        }
        Ok(())
    }

    pub fn kind(&self) -> &'static str {
        if self.is_postgres() {
            "postgres"
        } else {
            "sqlite"
        }
    }

    pub async fn execute(&self, sql: &str, params: &[DbVal]) -> anyhow::Result<u64> {
        match self {
            Self::Postgres(pool) => {
                let s = pg_sql(sql);
                let res = bind_pg(sqlx::query(&s), params).execute(pool).await?;
                Ok(res.rows_affected())
            }
            Self::Sqlite(conn) => {
                let db = conn.lock().unwrap_or_else(|p| p.into_inner());
                let vals = sqlite_params(params);
                let refs: Vec<&dyn ToSql> = vals.iter().map(|v| v as &dyn ToSql).collect();
                let changed = db.execute(sql, refs.as_slice())?;
                Ok(changed as u64)
            }
        }
    }

    pub async fn query_opt(&self, sql: &str, params: &[DbVal]) -> anyhow::Result<Option<DbRow>> {
        match self {
            Self::Postgres(pool) => {
                let s = pg_sql(sql);
                let row = bind_pg(sqlx::query(&s), params).fetch_optional(pool).await?;
                row.as_ref().map(read_pg_row).transpose()
            }
            Self::Sqlite(conn) => {
                let db = conn.lock().unwrap_or_else(|p| p.into_inner());
                let mut stmt = db.prepare(sql)?;
                let count = stmt.column_count();
                let vals = sqlite_params(params);
                let refs: Vec<&dyn ToSql> = vals.iter().map(|v| v as &dyn ToSql).collect();
                let mut rows = stmt.query(refs.as_slice())?;
                match rows.next()? {
                    Some(r) => Ok(Some(read_sqlite_row(r, count)?)),
                    None => Ok(None),
                }
            }
        }
    }

    pub async fn query_all(&self, sql: &str, params: &[DbVal]) -> anyhow::Result<Vec<DbRow>> {
        match self {
            Self::Postgres(pool) => {
                let s = pg_sql(sql);
                let rows = bind_pg(sqlx::query(&s), params).fetch_all(pool).await?;
                rows.iter().map(read_pg_row).collect()
            }
            Self::Sqlite(conn) => {
                let db = conn.lock().unwrap_or_else(|p| p.into_inner());
                let mut stmt = db.prepare(sql)?;
                let count = stmt.column_count();
                let vals = sqlite_params(params);
                let refs: Vec<&dyn ToSql> = vals.iter().map(|v| v as &dyn ToSql).collect();
                let mut rows = stmt.query(refs.as_slice())?;
                let mut out = Vec::new();
                while let Some(r) = rows.next()? {
                    out.push(read_sqlite_row(r, count)?);
                }
                Ok(out)
            }
        }
    }

    pub async fn execute_tx(&self, stmts: &[TxStmt]) -> anyhow::Result<()> {
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                for st in stmts {
                    let s = pg_sql(&st.sql);
                    bind_pg(sqlx::query(&s), &st.params).execute(&mut *tx).await?;
                }
                tx.commit().await?;
                Ok(())
            }
            Self::Sqlite(conn) => {
                let mut db = conn.lock().unwrap_or_else(|p| p.into_inner());
                let tx = db.transaction()?;
                for st in stmts {
                    let vals = sqlite_params(&st.params);
                    let refs: Vec<&dyn ToSql> = vals.iter().map(|v| v as &dyn ToSql).collect();
                    tx.execute(&st.sql, refs.as_slice())?;
                }
                tx.commit()?;
                Ok(())
            }
        }
    }

    /// Transaction atomique pour l'enregistrement d'un lot de messages avec vérification
    /// d'existence des destinataires et de quota.
    pub async fn store_messages_tx(
        &self,
        sender: &str,
        now: i64,
        max_pending_messages: i64,
        max_pending_bytes: i64,
        prepared: &[(String, Vec<u8>, i64, Option<String>)],
    ) -> Result<Vec<(i64, String)>, StoreMsgError> {
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await.map_err(|e| StoreMsgError::Db(e.into()))?;
                let mut saved = Vec::with_capacity(prepared.len());
                for (to, payload, size, s3_key) in prepared {
                    let known: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM devices WHERE id = $1)")
                        .bind(to.as_str())
                        .fetch_one(&mut *tx)
                        .await
                        .map_err(|e| StoreMsgError::Db(e.into()))?;
                    if !known {
                        return Err(StoreMsgError::NotFound(to.clone()));
                    }
                    if max_pending_messages > 0 || max_pending_bytes > 0 {
                        let (count, bytes): (i64, i64) = sqlx::query_as(
                            "SELECT COUNT(*), COALESCE(SUM(CASE WHEN size > 0 THEN size ELSE OCTET_LENGTH(payload) END), 0)::BIGINT
                             FROM messages WHERE recipient = $1 AND acked = 0",
                        )
                        .bind(to.as_str())
                        .fetch_one(&mut *tx)
                        .await
                        .map_err(|e| StoreMsgError::Db(e.into()))?;
                        let over_count = max_pending_messages > 0 && count >= max_pending_messages;
                        let over_bytes = max_pending_bytes > 0 && bytes + *size > max_pending_bytes;
                        if over_count || over_bytes {
                            return Err(StoreMsgError::Full(to.clone()));
                        }
                    }
                    let sf = crate::snowflake::next_id_string();
                    let id: i64 = sqlx::query_scalar(
                        "INSERT INTO messages (recipient, sender, sent_ms, payload, acked, size, s3_key, snowflake_id)
                         VALUES ($1, $2, $3, $4, 0, $5, $6, $7)
                         RETURNING id",
                    )
                    .bind(to.as_str())
                    .bind(sender)
                    .bind(now)
                    .bind(payload.as_slice())
                    .bind(*size)
                    .bind(s3_key.as_deref())
                    .bind(sf.as_str())
                    .fetch_one(&mut *tx)
                    .await
                    .map_err(|e| StoreMsgError::Db(e.into()))?;
                    saved.push((id, to.clone()));
                }
                tx.commit().await.map_err(|e| StoreMsgError::Db(e.into()))?;
                Ok(saved)
            }
            Self::Sqlite(conn) => {
                let mut db = conn.lock().unwrap_or_else(|p| p.into_inner());
                let tx = db.transaction().map_err(|e| StoreMsgError::Db(e.into()))?;
                let mut saved = Vec::with_capacity(prepared.len());
                for (to, payload, size, s3_key) in prepared {
                    let known: bool = tx
                        .query_row("SELECT EXISTS (SELECT 1 FROM devices WHERE id = ?1)", rusqlite::params![to], |row| row.get(0))
                        .map_err(|e| StoreMsgError::Db(e.into()))?;
                    if !known {
                        return Err(StoreMsgError::NotFound(to.clone()));
                    }
                    if max_pending_messages > 0 || max_pending_bytes > 0 {
                        let (count, bytes): (i64, i64) = tx
                            .query_row(
                                "SELECT COUNT(*), COALESCE(SUM(CASE WHEN size > 0 THEN size ELSE LENGTH(payload) END), 0)
                                 FROM messages WHERE recipient = ?1 AND acked = 0",
                                rusqlite::params![to],
                                |row| Ok((row.get(0)?, row.get(1)?)),
                            )
                            .map_err(|e| StoreMsgError::Db(e.into()))?;
                        let over_count = max_pending_messages > 0 && count >= max_pending_messages;
                        let over_bytes = max_pending_bytes > 0 && bytes + *size > max_pending_bytes;
                        if over_count || over_bytes {
                            return Err(StoreMsgError::Full(to.clone()));
                        }
                    }
                    let sf = crate::snowflake::next_id_string();
                    tx.execute(
                        "INSERT INTO messages (recipient, sender, sent_ms, payload, acked, size, s3_key, snowflake_id)
                         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7)",
                        rusqlite::params![to, sender, now, payload, size, s3_key, sf],
                    )
                    .map_err(|e| StoreMsgError::Db(e.into()))?;
                    saved.push((tx.last_insert_rowid(), to.clone()));
                }
                tx.commit().map_err(|e| StoreMsgError::Db(e.into()))?;
                Ok(saved)
            }
        }
    }
}

fn backfill_sqlite_snowflakes(db: &Connection) -> anyhow::Result<()> {
    let specs = [
        ("discord_accounts", "discord_id", "user_id", "created"),
        ("accounts", "username", "user_id", "created"),
        ("profile_media", "id", "snowflake_id", "created_ms"),
    ];
    for (table, pk, target, ts_col) in specs {
        let mut stmt = db.prepare(&format!(
            "SELECT {pk}, {ts_col} FROM {table} WHERE {target} IS NULL OR {target} = '' ORDER BY {ts_col}, {pk}"
        ))?;
        let rows: Vec<(String, i64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        for (seq, (id, ts)) in rows.into_iter().enumerate() {
            let sf = crate::snowflake::id_for_timestamp_string(ts + (seq as i64 / 4096), seq as i64);
            db.execute(
                &format!("UPDATE {table} SET {target} = ?1 WHERE {pk} = ?2"),
                rusqlite::params![sf, id],
            )?;
        }
    }
    let mut stmt = db.prepare(
        "SELECT id, sent_ms FROM messages WHERE snowflake_id IS NULL OR snowflake_id = '' ORDER BY id",
    )?;
    let msg_rows: Vec<(i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    for (seq, (id, ts)) in msg_rows.into_iter().enumerate() {
        let sf = crate::snowflake::id_for_timestamp_string(ts + (seq as i64 / 4096), seq as i64);
        db.execute(
            "UPDATE messages SET snowflake_id = ?1 WHERE id = ?2",
            rusqlite::params![sf, id],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pg_sql_rewrites_placeholders_outside_quotes() {
        let sql = "SELECT * FROM discord_accounts WHERE discord_id != ?1 AND LOWER(username) LIKE ?2 ESCAPE '\\' AND note = '?3''?4' AND x = ?10";
        assert_eq!(
            pg_sql(sql),
            "SELECT * FROM discord_accounts WHERE discord_id != $1 AND LOWER(username) LIKE $2 ESCAPE '\\' AND note = '?3''?4' AND x = $10"
        );
    }
}

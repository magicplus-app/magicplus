//! Générateur d'identifiants Snowflake 64 bits (format façon Discord) pour MagicPlus.
//!
//! Structure (entier positif 63 bits, toujours sérialisé en chaîne décimale JSON pour éviter
//! toute perte de précision au-delà de `Number.MAX_SAFE_INTEGER` en JavaScript) :
//! - Bits `62..22` (41 bits, signé) : millisecondes écoulées depuis `MAGICPLUS_EPOCH_MS` (`2026-01-01T00:00:00Z`)
//! - Bits `21..17` (5 bits)          : `worker_id` (`MAGICPLUS_WORKER_ID`, `0..=31`, défaut `0`)
//! - Bits `16..12` (5 bits)          : `process_id` (`MAGICPLUS_PROCESS_ID`, `0..=31`, défaut `0`)
//! - Bits `11..0`  (12 bits)         : séquence monotone (`0..=4095` par ms)

use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Époque MagicPlus : 1er janvier 2026 à 00:00:00 UTC (en millisecondes Unix).
pub const MAGICPLUS_EPOCH_MS: i64 = 1_767_225_600_000;

const WORKER_BITS: u32 = 5;
const PROCESS_BITS: u32 = 5;
const SEQUENCE_BITS: u32 = 12;

const MAX_WORKER_ID: i64 = (1 << WORKER_BITS) - 1;
const MAX_PROCESS_ID: i64 = (1 << PROCESS_BITS) - 1;
const MAX_SEQUENCE: i64 = (1 << SEQUENCE_BITS) - 1;

const PROCESS_SHIFT: u32 = SEQUENCE_BITS;
const WORKER_SHIFT: u32 = SEQUENCE_BITS + PROCESS_BITS;
const TIMESTAMP_SHIFT: u32 = SEQUENCE_BITS + PROCESS_BITS + WORKER_BITS;

struct GeneratorState {
    last_ms: i64,
    sequence: i64,
}

pub struct SnowflakeGenerator {
    worker_id: i64,
    process_id: i64,
    state: Mutex<GeneratorState>,
}

impl SnowflakeGenerator {
    pub fn new(worker_id: i64, process_id: i64) -> Self {
        Self {
            worker_id: worker_id.clamp(0, MAX_WORKER_ID),
            process_id: process_id.clamp(0, MAX_PROCESS_ID),
            state: Mutex::new(GeneratorState { last_ms: -1, sequence: 0 }),
        }
    }

    pub fn from_env() -> Self {
        let worker_id = std::env::var("MAGICPLUS_WORKER_ID")
            .ok()
            .and_then(|v| v.trim().parse::<i64>().ok())
            .unwrap_or(0);
        let process_id = std::env::var("MAGICPLUS_PROCESS_ID")
            .ok()
            .and_then(|v| v.trim().parse::<i64>().ok())
            .unwrap_or(0);
        Self::new(worker_id, process_id)
    }

    fn current_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(MAGICPLUS_EPOCH_MS)
    }

    /// Génère un nouvel identifiant Snowflake strictement croissant.
    pub fn next_id(&self) -> i64 {
        let mut st = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let mut now = Self::current_ms();
        if now < st.last_ms {
            // Résistance aux légers reculs d'horloge NTP : on reste sur la dernière ms connue.
            now = st.last_ms;
        }
        if now == st.last_ms {
            st.sequence = (st.sequence + 1) & MAX_SEQUENCE;
            if st.sequence == 0 {
                // Saturation des 4096 IDs/ms : on attend la milliseconde suivante.
                while now <= st.last_ms {
                    std::hint::spin_loop();
                    now = Self::current_ms();
                }
            }
        } else {
            st.sequence = 0;
        }
        st.last_ms = now;
        compose(now, self.worker_id, self.process_id, st.sequence)
    }

    /// Génère un Snowflake à partir d'un timestamp historique (utilisé pour le backfill
    /// afin que l'horodatage encodé corresponde à la date d'origine de la ligne).
    pub fn id_for_timestamp(&self, ts_ms: i64, sequence: i64) -> i64 {
        let clamped_ts = ts_ms.max(MAGICPLUS_EPOCH_MS);
        compose(clamped_ts, self.worker_id, self.process_id, sequence & MAX_SEQUENCE)
    }
}

fn compose(ts_ms: i64, worker_id: i64, process_id: i64, sequence: i64) -> i64 {
    let delta = (ts_ms - MAGICPLUS_EPOCH_MS).max(0);
    (delta << TIMESTAMP_SHIFT)
        | ((worker_id & MAX_WORKER_ID) << WORKER_SHIFT)
        | ((process_id & MAX_PROCESS_ID) << PROCESS_SHIFT)
        | (sequence & MAX_SEQUENCE)
}

fn global() -> &'static SnowflakeGenerator {
    static GEN: OnceLock<SnowflakeGenerator> = OnceLock::new();
    GEN.get_or_init(SnowflakeGenerator::from_env)
}

/// Génère un Snowflake global unique sous forme d'entier 64 bits.
pub fn next_id() -> i64 {
    global().next_id()
}

/// Génère un Snowflake global unique sous forme de chaîne décimale (format Discord JSON).
pub fn next_id_string() -> String {
    next_id().to_string()
}

/// Génère un Snowflake horodaté pour le backfill d'enregistrements existants.
pub fn id_for_timestamp_string(ts_ms: i64, sequence: i64) -> String {
    global().id_for_timestamp(ts_ms, sequence).to_string()
}

/// Extrait l'horodatage Unix (en millisecondes) encodé dans un Snowflake MagicPlus.
pub fn timestamp_ms(id: i64) -> i64 {
    (id >> TIMESTAMP_SHIFT) + MAGICPLUS_EPOCH_MS
}

/// Vérifie qu'une chaîne représente un Snowflake décimal valide (positif non nul, 1 à 20 chiffres).
pub fn valid_snowflake(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 20
        && raw.bytes().all(|b| b.is_ascii_digit())
        && raw.parse::<u64>().is_ok_and(|n| n > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn unique_and_monotonic_burst() {
        let gen = SnowflakeGenerator::new(3, 7);
        let mut seen = HashSet::new();
        let mut prev = 0_i64;
        for _ in 0..5_000 {
            let id = gen.next_id();
            assert!(id > prev, "ids must strictly increase: {id} <= {prev}");
            assert!(seen.insert(id), "duplicate snowflake generated: {id}");
            prev = id;
        }
    }

    #[test]
    fn roundtrip_timestamp() {
        let gen = SnowflakeGenerator::new(1, 2);
        let ts = MAGICPLUS_EPOCH_MS + 12_345_678;
        let id = gen.id_for_timestamp(ts, 42);
        assert_eq!(timestamp_ms(id), ts);
        assert_eq!(id & MAX_SEQUENCE, 42);
        assert_eq!((id >> PROCESS_SHIFT) & MAX_PROCESS_ID, 2);
        assert_eq!((id >> WORKER_SHIFT) & MAX_WORKER_ID, 1);
    }

    #[test]
    fn validation() {
        assert!(valid_snowflake("123456789012345678"));
        assert!(!valid_snowflake(""));
        assert!(!valid_snowflake("0"));
        assert!(!valid_snowflake("-123"));
        assert!(!valid_snowflake("abc123"));
        assert!(!valid_snowflake("999999999999999999999"));
    }
}

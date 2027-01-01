use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};

pub const WAVEFORM_PEAK_COUNT: usize = 256;
const MAX_WAVEFORM_ENTRIES: i64 = 4000;
const MAX_KEY_BYTES: usize = 512;

fn validate_key(cache_key: &str) -> Result<(), StoreError> {
    if cache_key.is_empty() || cache_key.len() > MAX_KEY_BYTES {
        return Err(StoreError::InvalidInput("invalid waveform cache key"));
    }
    Ok(())
}

impl Store {
    pub fn waveform_peaks(&self, cache_key: &str) -> Result<Option<Vec<u8>>, StoreError> {
        validate_key(cache_key)?;
        let row: Option<Vec<u8>> = self
            .connection
            .query_row(
                "SELECT peaks FROM waveform_peaks WHERE cache_key = ?1",
                params![cache_key],
                |row| row.get(0),
            )
            .optional()?;
        match row {
            Some(peaks) if peaks.len() == WAVEFORM_PEAK_COUNT => Ok(Some(peaks)),
            _ => Ok(None),
        }
    }

    pub fn put_waveform_peaks(
        &mut self,
        cache_key: &str,
        peaks: &[u8],
        now: i64,
    ) -> Result<(), StoreError> {
        validate_key(cache_key)?;
        if peaks.len() != WAVEFORM_PEAK_COUNT {
            return Err(StoreError::InvalidInput("waveform peaks must be 256 bytes"));
        }
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO waveform_peaks (cache_key, peaks, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(cache_key) DO UPDATE SET peaks = excluded.peaks, updated_at = excluded.updated_at",
            params![cache_key, peaks, now],
        )?;
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM waveform_peaks", [], |r| r.get(0))?;
        if count > MAX_WAVEFORM_ENTRIES {
            let excess = count - MAX_WAVEFORM_ENTRIES;
            tx.execute(
                "DELETE FROM waveform_peaks WHERE cache_key IN (
                     SELECT cache_key FROM waveform_peaks ORDER BY updated_at ASC LIMIT ?1
                 )",
                params![excess],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn clear_waveform_peaks(&self) -> Result<(), StoreError> {
        self.connection.execute_batch(
            "DELETE FROM waveform_peaks;
             PRAGMA wal_checkpoint(TRUNCATE);",
        )?;
        Ok(())
    }
}

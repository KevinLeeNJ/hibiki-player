use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};

const MAX_LOUDNESS_ENTRIES: i64 = 20_000;
const MAX_KEY_BYTES: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CachedTrackLoudness {
    pub track_gain_db: f32,
    pub track_peak: f32,
}

fn validate_key(cache_key: &str) -> Result<(), StoreError> {
    if cache_key.is_empty() || cache_key.len() > MAX_KEY_BYTES {
        return Err(StoreError::InvalidInput("invalid loudness cache key"));
    }
    Ok(())
}

impl Store {
    pub fn track_loudness(
        &self,
        cache_key: &str,
    ) -> Result<Option<CachedTrackLoudness>, StoreError> {
        validate_key(cache_key)?;
        let row: Option<(f64, f64)> = self
            .connection
            .query_row(
                "SELECT track_gain_db, track_peak FROM track_loudness_cache WHERE cache_key = ?1",
                params![cache_key],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(row.and_then(|(gain, peak)| {
            let track_gain_db = gain as f32;
            let track_peak = peak as f32;
            (track_gain_db.is_finite() && track_peak.is_finite() && track_peak > 0.0).then_some(
                CachedTrackLoudness {
                    track_gain_db,
                    track_peak,
                },
            )
        }))
    }

    pub fn put_track_loudness(
        &mut self,
        cache_key: &str,
        track_gain_db: f32,
        track_peak: f32,
        now: i64,
    ) -> Result<(), StoreError> {
        validate_key(cache_key)?;
        if !track_gain_db.is_finite() || !track_peak.is_finite() || track_peak <= 0.0 {
            return Err(StoreError::InvalidInput("invalid loudness measurement"));
        }
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO track_loudness_cache (cache_key, track_gain_db, track_peak, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(cache_key) DO UPDATE SET
                track_gain_db = excluded.track_gain_db,
                track_peak = excluded.track_peak,
                updated_at = excluded.updated_at",
            params![
                cache_key,
                f64::from(track_gain_db),
                f64::from(track_peak),
                now
            ],
        )?;
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM track_loudness_cache", [], |r| {
            r.get(0)
        })?;
        if count > MAX_LOUDNESS_ENTRIES {
            let excess = count - MAX_LOUDNESS_ENTRIES;
            tx.execute(
                "DELETE FROM track_loudness_cache WHERE cache_key IN (
                     SELECT cache_key FROM track_loudness_cache ORDER BY updated_at ASC LIMIT ?1
                 )",
                params![excess],
            )?;
        }
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn track_loudness_cache_roundtrips_and_validates_inputs() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("loudness.sqlite")).unwrap();
        assert_eq!(store.track_loudness("online:wy:123").unwrap(), None);

        store
            .put_track_loudness("online:wy:123", -7.25, 0.98, 1000)
            .unwrap();
        let cached = store.track_loudness("online:wy:123").unwrap().unwrap();
        assert!((cached.track_gain_db - (-7.25)).abs() < 1e-4);
        assert!((cached.track_peak - 0.98).abs() < 1e-4);

        // Overwrite with updated value.
        store
            .put_track_loudness("online:wy:123", -6.5, 0.95, 2000)
            .unwrap();
        let updated = store.track_loudness("online:wy:123").unwrap().unwrap();
        assert!((updated.track_gain_db - (-6.5)).abs() < 1e-4);

        // Invalid values rejected.
        assert!(store.put_track_loudness("", -5.0, 0.9, 1000).is_err());
        assert!(store
            .put_track_loudness("online:wy:1", f32::NAN, 0.9, 1000)
            .is_err());
        assert!(store
            .put_track_loudness("online:wy:1", -5.0, 0.0, 1000)
            .is_err());
    }
}

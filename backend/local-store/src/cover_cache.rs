use crate::StoreError;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::time::Duration;

const BUSY_TIMEOUT: Duration = Duration::from_millis(1000);
const ACCESS_TOUCH_INTERVAL_MS: i64 = 60_000;
const VACUUM_PAGES: i64 = 200;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoverCacheRecord {
    pub cache_key: String,
    pub content_type: String,
    pub data: Vec<u8>,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub fetched_at: i64,
    pub accessed_at: i64,
    pub checked_at: i64,
}

/// Dedicated SQLite database (`hibiki-cache.sqlite`) storing binary cover art BLOBs
/// separately from `hibiki.sqlite` so large image payloads do not slow schema backups.
pub struct CoverCacheStore {
    connection: Connection,
}

impl CoverCacheStore {
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|_| {
                    StoreError::InvalidInput("failed to create cover cache directory")
                })?;
            }
        }
        let connection = Connection::open(path)?;
        connection.busy_timeout(BUSY_TIMEOUT)?;
        let _ = connection.pragma_update(None, "auto_vacuum", "INCREMENTAL");
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        connection.execute_batch(
            "CREATE TABLE IF NOT EXISTS cover_art_cache (
                cache_key TEXT PRIMARY KEY,
                content_type TEXT NOT NULL,
                data BLOB NOT NULL,
                byte_size INTEGER NOT NULL,
                etag TEXT,
                last_modified TEXT,
                fetched_at INTEGER NOT NULL,
                accessed_at INTEGER NOT NULL,
                checked_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_cover_art_accessed ON cover_art_cache(accessed_at);",
        )?;
        Ok(Self { connection })
    }

    pub fn open_readonly(path: &Path) -> Result<Self, StoreError> {
        let connection = Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        connection.busy_timeout(BUSY_TIMEOUT)?;
        let _ = connection.pragma_update(None, "query_only", "ON");
        Ok(Self { connection })
    }

    pub fn get_readonly(&self, cache_key: &str) -> Result<Option<CoverCacheRecord>, StoreError> {
        if cache_key.is_empty() {
            return Err(StoreError::InvalidInput("cache_key is required"));
        }
        let row = self
            .connection
            .prepare_cached(
                "SELECT cache_key, content_type, data, etag, last_modified,
                        fetched_at, accessed_at, checked_at
                 FROM cover_art_cache
                 WHERE cache_key = ?1",
            )?
            .query_row(params![cache_key], |r| {
                Ok(CoverCacheRecord {
                    cache_key: r.get(0)?,
                    content_type: r.get(1)?,
                    data: r.get(2)?,
                    etag: r.get(3)?,
                    last_modified: r.get(4)?,
                    fetched_at: r.get(5)?,
                    accessed_at: r.get(6)?,
                    checked_at: r.get(7)?,
                })
            })
            .optional()?;
        Ok(row)
    }

    pub fn touch_accessed(&self, cache_key: &str, accessed_at: i64) -> Result<(), StoreError> {
        self.connection.execute(
            "UPDATE cover_art_cache SET accessed_at = ?2 WHERE cache_key = ?1",
            params![cache_key, accessed_at],
        )?;
        Ok(())
    }

    pub fn get(
        &self,
        cache_key: &str,
        now_ms: i64,
    ) -> Result<Option<CoverCacheRecord>, StoreError> {
        let Some(mut record) = self.get_readonly(cache_key)? else {
            return Ok(None);
        };
        if now_ms.saturating_sub(record.accessed_at) > ACCESS_TOUCH_INTERVAL_MS {
            let _ = self.touch_accessed(cache_key, now_ms);
            record.accessed_at = now_ms;
        }
        Ok(Some(record))
    }

    pub fn put(&mut self, record: &CoverCacheRecord) -> Result<(), StoreError> {
        if record.cache_key.is_empty() {
            return Err(StoreError::InvalidInput("cache_key is required"));
        }
        let byte_size = record.data.len() as i64;
        self.connection.execute(
            "INSERT INTO cover_art_cache (
                cache_key, content_type, data, byte_size, etag, last_modified,
                fetched_at, accessed_at, checked_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(cache_key) DO UPDATE SET
                content_type = excluded.content_type,
                data = excluded.data,
                byte_size = excluded.byte_size,
                etag = excluded.etag,
                last_modified = excluded.last_modified,
                fetched_at = excluded.fetched_at,
                accessed_at = excluded.accessed_at,
                checked_at = excluded.checked_at",
            params![
                record.cache_key,
                record.content_type,
                record.data,
                byte_size,
                record.etag,
                record.last_modified,
                record.fetched_at,
                record.accessed_at,
                record.checked_at,
            ],
        )?;
        Ok(())
    }

    pub fn touch_checked(
        &self,
        cache_key: &str,
        checked_at: i64,
        etag: Option<&str>,
        last_modified: Option<&str>,
    ) -> Result<(), StoreError> {
        self.connection.execute(
            "UPDATE cover_art_cache
             SET checked_at = ?2,
                 etag = COALESCE(?3, etag),
                 last_modified = COALESCE(?4, last_modified)
             WHERE cache_key = ?1",
            params![cache_key, checked_at, etag, last_modified],
        )?;
        Ok(())
    }

    pub fn prune(&mut self, max_bytes: u64) -> Result<usize, StoreError> {
        let total: i64 = self.connection.query_row(
            "SELECT COALESCE(SUM(byte_size), 0) FROM cover_art_cache",
            [],
            |r| r.get(0),
        )?;
        let budget = max_bytes as i64;
        if total <= budget {
            return Ok(0);
        }
        let target = if max_bytes >= 1024 {
            (budget * 9) / 10
        } else {
            budget
        };
        let tx = self.connection.transaction()?;
        let mut stmt = tx.prepare(
            "SELECT cache_key, byte_size FROM cover_art_cache
             ORDER BY accessed_at ASC, fetched_at ASC, rowid ASC",
        )?;
        let rows: Vec<(String, i64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let mut remaining = total;
        let mut removed = 0usize;
        for (key, size) in rows {
            if remaining <= target {
                break;
            }
            removed += tx.execute(
                "DELETE FROM cover_art_cache WHERE cache_key = ?1",
                params![key],
            )?;
            remaining = remaining.saturating_sub(size);
        }
        tx.commit()?;
        if removed > 0 {
            let _ = self
                .connection
                .execute_batch(&format!("PRAGMA incremental_vacuum({VACUUM_PAGES});"));
        }
        Ok(removed)
    }

    pub fn stats(&self) -> Result<(u64, usize), StoreError> {
        let (bytes, count): (i64, i64) = self.connection.query_row(
            "SELECT COALESCE(SUM(byte_size), 0), COUNT(*) FROM cover_art_cache",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok((bytes.max(0) as u64, count.max(0) as usize))
    }

    pub fn clear(&mut self) -> Result<(), StoreError> {
        self.connection.execute("DELETE FROM cover_art_cache", [])?;
        let _ = self
            .connection
            .execute_batch("PRAGMA incremental_vacuum; PRAGMA wal_checkpoint(TRUNCATE);");
        Ok(())
    }

    pub fn delete_by_key_prefixes(&mut self, prefixes: &[String]) -> Result<usize, StoreError> {
        let mut removed = 0usize;
        for prefix in prefixes {
            let trimmed = prefix.trim();
            if trimmed.is_empty() {
                continue;
            }
            let pattern = format!("{}%", crate::cache_cleanup::escape_like_prefix(trimmed));
            removed += self.connection.execute(
                "DELETE FROM cover_art_cache WHERE cache_key LIKE ?1 ESCAPE '\\'",
                params![pattern],
            )?;
        }
        if removed > 0 {
            let _ = self
                .connection
                .execute_batch(&format!("PRAGMA incremental_vacuum({VACUUM_PAGES});"));
        }
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(key: &str, data: Vec<u8>, accessed_at: i64, checked_at: i64) -> CoverCacheRecord {
        CoverCacheRecord {
            cache_key: key.into(),
            content_type: "image/png".into(),
            data,
            etag: Some("\"v1\"".into()),
            last_modified: Some("Mon, 01 Jan 2024 00:00:00 GMT".into()),
            fetched_at: accessed_at,
            accessed_at,
            checked_at,
        }
    }

    #[test]
    fn round_trips_touches_checked_and_evicts_lru() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("hibiki-cache.sqlite");
        let mut store = CoverCacheStore::open(&db_path).unwrap();

        store
            .put(&sample("a", vec![1u8; 64], 1_000, 1_000))
            .unwrap();
        store
            .put(&sample("b", vec![2u8; 64], 2_000, 2_000))
            .unwrap();
        store
            .put(&sample("c", vec![3u8; 64], 3_000, 3_000))
            .unwrap();

        // Reading "a" after > 60s bumps its accessed_at so "b" becomes LRU.
        let got = store.get("a", 100_000).unwrap().unwrap();
        assert_eq!(got.accessed_at, 100_000);
        assert_eq!(got.data, vec![1u8; 64]);

        store
            .touch_checked("a", 200_000, Some("\"v2\""), None)
            .unwrap();
        let refreshed = store.get("a", 200_000).unwrap().unwrap();
        assert_eq!(refreshed.checked_at, 200_000);
        assert_eq!(refreshed.etag.as_deref(), Some("\"v2\""));
        assert_eq!(
            refreshed.last_modified.as_deref(),
            Some("Mon, 01 Jan 2024 00:00:00 GMT")
        );

        let removed = store.prune(140).unwrap();
        assert_eq!(removed, 1);
        assert!(store.get("b", 200_000).unwrap().is_none());
        assert!(store.get("a", 200_000).unwrap().is_some());
        assert!(store.get("c", 200_000).unwrap().is_some());

        assert_eq!(store.stats().unwrap(), (128, 2));

        store
            .put(&sample("subsonic:s1:al-1", vec![4u8; 32], 4_000, 4_000))
            .unwrap();
        store
            .put(&sample("subsonic:s2:al-2", vec![5u8; 32], 5_000, 5_000))
            .unwrap();
        assert_eq!(
            store
                .delete_by_key_prefixes(&["subsonic:s1:".into()])
                .unwrap(),
            1
        );
        assert!(store.get("subsonic:s1:al-1", 5_000).unwrap().is_none());
        assert!(store.get("subsonic:s2:al-2", 5_000).unwrap().is_some());

        store.clear().unwrap();
        assert_eq!(store.stats().unwrap(), (0, 0));
    }
}

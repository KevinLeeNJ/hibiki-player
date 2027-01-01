use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataCacheEntry {
    pub cache_key: String,
    pub entity_type: String,
    pub source_platform: Option<String>,
    pub payload_json: String,
    pub status: String,
    pub byte_size: i64,
    pub fetched_at: i64,
    pub accessed_at: i64,
    pub expires_at: i64,
}

impl Store {
    pub fn get_metadata_cache(
        &self,
        cache_key: &str,
        now_ms: i64,
    ) -> Result<Option<MetadataCacheEntry>, StoreError> {
        Ok(self
            .get_metadata_cache_swr(cache_key, now_ms, 0)?
            .and_then(|(entry, is_stale)| (!is_stale).then_some(entry)))
    }

    pub fn get_metadata_cache_swr(
        &self,
        cache_key: &str,
        now_ms: i64,
        max_stale_ms: i64,
    ) -> Result<Option<(MetadataCacheEntry, bool)>, StoreError> {
        if cache_key.trim().is_empty() {
            return Err(StoreError::InvalidInput("cache_key is required"));
        }
        let row = self
            .connection
            .query_row(
                "SELECT cache_key, entity_type, source_platform, payload_json, status,
                        byte_size, fetched_at, accessed_at, expires_at
                 FROM metadata_enrichment_cache
                 WHERE cache_key = ?1",
                params![cache_key],
                |r| {
                    Ok(MetadataCacheEntry {
                        cache_key: r.get(0)?,
                        entity_type: r.get(1)?,
                        source_platform: r.get(2)?,
                        payload_json: r.get(3)?,
                        status: r.get(4)?,
                        byte_size: r.get(5)?,
                        fetched_at: r.get(6)?,
                        accessed_at: r.get(7)?,
                        expires_at: r.get(8)?,
                    })
                },
            )
            .optional()?;
        let Some(mut entry) = row else {
            return Ok(None);
        };
        let is_stale = entry.expires_at <= now_ms;
        if is_stale {
            if entry.status != "hit" || entry.expires_at.saturating_add(max_stale_ms) <= now_ms {
                return Ok(None);
            }
            return Ok(Some((entry, true)));
        }
        let _ = self.connection.execute(
            "UPDATE metadata_enrichment_cache SET accessed_at = ?2 WHERE cache_key = ?1",
            params![cache_key, now_ms],
        );
        entry.accessed_at = now_ms;
        Ok(Some((entry, false)))
    }

    pub fn put_metadata_cache(&mut self, entry: &MetadataCacheEntry) -> Result<(), StoreError> {
        if entry.cache_key.trim().is_empty() {
            return Err(StoreError::InvalidInput("cache_key is required"));
        }
        let byte_size = if entry.byte_size > 0 {
            entry.byte_size
        } else {
            (entry.cache_key.len() + entry.payload_json.len()) as i64
        };
        self.connection.execute(
            "INSERT INTO metadata_enrichment_cache (
                cache_key, entity_type, source_platform, payload_json, status,
                byte_size, fetched_at, accessed_at, expires_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(cache_key) DO UPDATE SET
                entity_type = excluded.entity_type,
                source_platform = excluded.source_platform,
                payload_json = excluded.payload_json,
                status = excluded.status,
                byte_size = excluded.byte_size,
                fetched_at = excluded.fetched_at,
                accessed_at = excluded.accessed_at,
                expires_at = excluded.expires_at",
            params![
                entry.cache_key,
                entry.entity_type,
                entry.source_platform,
                entry.payload_json,
                entry.status,
                byte_size,
                entry.fetched_at,
                entry.accessed_at,
                entry.expires_at,
            ],
        )?;
        Ok(())
    }

    pub fn prune_metadata_cache(
        &mut self,
        max_bytes: i64,
        now_ms: i64,
    ) -> Result<usize, StoreError> {
        let tx = self.connection.transaction()?;
        let mut removed = tx.execute(
            "DELETE FROM metadata_enrichment_cache WHERE expires_at <= ?1",
            params![now_ms],
        )?;
        let budget = max_bytes.max(0);
        let total: i64 = tx.query_row(
            "SELECT COALESCE(SUM(byte_size), 0) FROM metadata_enrichment_cache",
            [],
            |r| r.get(0),
        )?;
        if total > budget {
            let mut stmt = tx.prepare(
                "SELECT cache_key, byte_size FROM metadata_enrichment_cache
                 ORDER BY accessed_at ASC, fetched_at ASC",
            )?;
            let rows: Vec<(String, i64)> = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt);

            let mut remaining = total;
            for (key, size) in rows {
                if remaining <= budget {
                    break;
                }
                removed += tx.execute(
                    "DELETE FROM metadata_enrichment_cache WHERE cache_key = ?1",
                    params![key],
                )?;
                remaining -= size;
            }
        }
        tx.commit()?;
        Ok(removed)
    }

    pub fn clear_metadata_cache(&mut self) -> Result<(), StoreError> {
        self.connection
            .execute("DELETE FROM metadata_enrichment_cache", [])?;
        Ok(())
    }

    pub fn metadata_cache_stats(&self) -> Result<(u64, usize), StoreError> {
        let (bytes, count): (i64, i64) = self.connection.query_row(
            "SELECT COALESCE(SUM(byte_size), 0), COUNT(*) FROM metadata_enrichment_cache",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok((bytes.max(0) as u64, count.max(0) as usize))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(key: &str, accessed_at: i64, expires_at: i64, size: i64) -> MetadataCacheEntry {
        MetadataCacheEntry {
            cache_key: key.into(),
            entity_type: "artist".into(),
            source_platform: Some("wy".into()),
            payload_json: "{}".into(),
            status: "hit".into(),
            byte_size: size,
            fetched_at: accessed_at,
            accessed_at,
            expires_at,
        }
    }

    #[test]
    fn stores_checks_ttl_and_prunes_lru() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("meta.sqlite3")).unwrap();

        store
            .put_metadata_cache(&sample("expired", 10, 50, 100))
            .unwrap();
        store
            .put_metadata_cache(&sample("old", 20, 1000, 100))
            .unwrap();
        store
            .put_metadata_cache(&sample("new", 30, 1000, 100))
            .unwrap();

        assert!(store.get_metadata_cache("expired", 100).unwrap().is_none());
        assert!(store.get_metadata_cache("old", 100).unwrap().is_some());
        // "old" was just accessed at 100, so "new" (accessed at 30) is now the LRU entry.
        let removed = store.prune_metadata_cache(120, 100).unwrap();
        assert_eq!(removed, 2); // expired + new
        assert!(store.get_metadata_cache("old", 100).unwrap().is_some());
        assert!(store.get_metadata_cache("new", 100).unwrap().is_none());

        let (bytes, count) = store.metadata_cache_stats().unwrap();
        assert_eq!(bytes, 100);
        assert_eq!(count, 1);

        store.clear_metadata_cache().unwrap();
        assert_eq!(store.metadata_cache_stats().unwrap(), (0, 0));
    }
}

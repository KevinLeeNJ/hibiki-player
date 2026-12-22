use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserSourceRecord {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub author: String,
    pub homepage: String,
    pub content_hash: String,
    pub active: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

fn map_record(row: &Row<'_>) -> rusqlite::Result<UserSourceRecord> {
    Ok(UserSourceRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        version: row.get(3)?,
        author: row.get(4)?,
        homepage: row.get(5)?,
        content_hash: row.get(6)?,
        active: row.get::<_, i64>(7)? != 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

const SELECT_META_COLS: &str =
    "id, name, description, version, author, homepage, content_hash, active, created_at, updated_at";

impl Store {
    pub fn upsert_user_source(
        &mut self,
        record: &UserSourceRecord,
        script_gzip: &[u8],
    ) -> Result<UserSourceRecord, StoreError> {
        let existing: Option<(String, bool, i64)> = self
            .connection
            .query_row(
                "SELECT id, active, created_at FROM user_sources WHERE content_hash = ?1",
                params![record.content_hash],
                |row| Ok((row.get(0)?, row.get::<_, i64>(1)? != 0, row.get(2)?)),
            )
            .optional()?;

        if let Some((existing_id, existing_active, created_at)) = existing {
            self.connection.execute(
                "UPDATE user_sources
                 SET name = ?1, description = ?2, version = ?3, author = ?4, homepage = ?5,
                     script_gzip = ?6, updated_at = ?7
                 WHERE id = ?8",
                params![
                    record.name,
                    record.description,
                    record.version,
                    record.author,
                    record.homepage,
                    script_gzip,
                    record.updated_at,
                    existing_id
                ],
            )?;
            let mut out = record.clone();
            out.id = existing_id;
            out.active = existing_active;
            out.created_at = created_at;
            return Ok(out);
        }

        self.connection.execute(
            "INSERT INTO user_sources (
                id, name, description, version, author, homepage,
                content_hash, script_gzip, active, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                record.id,
                record.name,
                record.description,
                record.version,
                record.author,
                record.homepage,
                record.content_hash,
                script_gzip,
                i64::from(record.active),
                record.created_at,
                record.updated_at,
            ],
        )?;
        Ok(record.clone())
    }

    pub fn list_user_sources(&self) -> Result<Vec<UserSourceRecord>, StoreError> {
        let sql = format!(
            "SELECT {SELECT_META_COLS} FROM user_sources ORDER BY active DESC, updated_at DESC"
        );
        let mut stmt = self.connection.prepare(&sql)?;
        let rows = stmt
            .query_map([], map_record)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn get_user_source_script(
        &self,
        id: &str,
    ) -> Result<Option<(UserSourceRecord, Vec<u8>)>, StoreError> {
        let sql = format!("SELECT {SELECT_META_COLS}, script_gzip FROM user_sources WHERE id = ?1");
        self.connection
            .query_row(&sql, params![id], |row| {
                let rec = map_record(row)?;
                let blob: Vec<u8> = row.get(10)?;
                Ok((rec, blob))
            })
            .optional()
            .map_err(Into::into)
    }

    pub fn get_active_user_source(
        &self,
    ) -> Result<Option<(UserSourceRecord, Vec<u8>)>, StoreError> {
        let sql = format!(
            "SELECT {SELECT_META_COLS}, script_gzip FROM user_sources WHERE active = 1 ORDER BY updated_at DESC LIMIT 1"
        );
        self.connection
            .query_row(&sql, [], |row| {
                let rec = map_record(row)?;
                let blob: Vec<u8> = row.get(10)?;
                Ok((rec, blob))
            })
            .optional()
            .map_err(Into::into)
    }

    pub fn set_active_user_source(&mut self, id: Option<&str>) -> Result<(), StoreError> {
        let tx = self.connection.transaction()?;
        if let Some(target_id) = id {
            let exists: Option<String> = tx
                .query_row(
                    "SELECT id FROM user_sources WHERE id = ?1",
                    params![target_id],
                    |row| row.get(0),
                )
                .optional()?;
            if exists.is_none() {
                return Err(StoreError::InvalidInput("user source not found"));
            }
        }
        tx.execute("UPDATE user_sources SET active = 0", [])?;
        if let Some(target_id) = id {
            tx.execute(
                "UPDATE user_sources SET active = 1 WHERE id = ?1",
                params![target_id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn delete_user_source(&mut self, id: &str) -> Result<bool, StoreError> {
        let changed = self
            .connection
            .execute("DELETE FROM user_sources WHERE id = ?1", params![id])?;
        Ok(changed > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: &str, hash: &str, name: &str, ts: i64) -> UserSourceRecord {
        UserSourceRecord {
            id: id.into(),
            name: name.into(),
            description: "desc".into(),
            version: "1.0.0".into(),
            author: "author".into(),
            homepage: "https://example.com".into(),
            content_hash: hash.into(),
            active: false,
            created_at: ts,
            updated_at: ts,
        }
    }

    #[test]
    fn user_sources_crud_dedup_and_atomic_activate() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut store = Store::open(&dir.path().join("test.sqlite")).expect("open store");

        let r1 = store
            .upsert_user_source(&sample("src-1", "hash-a", "Alpha", 100), b"gz1")
            .expect("insert 1");
        assert_eq!(r1.id, "src-1");

        // Same content hash deduplicates and preserves id/created_at
        let dup = store
            .upsert_user_source(&sample("src-dup", "hash-a", "Alpha Renamed", 200), b"gz1b")
            .expect("dedup");
        assert_eq!(dup.id, "src-1");
        assert_eq!(dup.created_at, 100);
        assert_eq!(dup.updated_at, 200);
        assert_eq!(store.list_user_sources().unwrap().len(), 1);

        store
            .upsert_user_source(&sample("src-2", "hash-b", "Beta", 300), b"gz2")
            .expect("insert 2");
        store
            .set_active_user_source(Some("src-1"))
            .expect("activate 1");
        assert_eq!(
            store.get_active_user_source().unwrap().unwrap().0.id,
            "src-1"
        );

        store
            .set_active_user_source(Some("src-2"))
            .expect("activate 2");
        assert_eq!(
            store.get_active_user_source().unwrap().unwrap().0.id,
            "src-2"
        );
        let list = store.list_user_sources().unwrap();
        assert_eq!(list.iter().filter(|s| s.active).count(), 1);

        assert!(store.set_active_user_source(Some("missing")).is_err());
        assert_eq!(
            store.get_active_user_source().unwrap().unwrap().0.id,
            "src-2"
        );

        assert!(store.delete_user_source("src-1").unwrap());
        assert!(!store.delete_user_source("src-1").unwrap());
        assert_eq!(store.list_user_sources().unwrap().len(), 1);
    }
}

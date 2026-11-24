use crate::{LyricsBinding, Scope, Store, StoreError};
use rusqlite::{params, OptionalExtension};

pub const MAX_PAGE: u32 = 100;

impl Store {
    /// Read the binding, unless the media file changed since the user made the choice.
    pub fn lyrics_binding(&self, scope: &Scope) -> Result<Option<LyricsBinding>, StoreError> {
        scope.validate()?;
        let row = self
            .connection
            .prepare_cached(
                "SELECT selection, offset_ms FROM lyrics_bindings
                 WHERE server_id = ?1 AND account_id = ?2 AND song_id = ?3 AND media_version = ?4",
            )?
            .query_row(
                params![
                    scope.server_id,
                    scope.account_id,
                    scope.song_id,
                    scope.media_version
                ],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        row.map(|(selection, offset_ms)| binding(selection, offset_ms))
            .transpose()
    }

    /// Store the binding; an empty one removes it.
    pub fn put_lyrics_binding(
        &self,
        scope: &Scope,
        binding: &LyricsBinding,
    ) -> Result<(), StoreError> {
        scope.validate()?;
        if binding.is_empty() {
            self.connection.execute(
                "DELETE FROM lyrics_bindings
                 WHERE server_id = ?1 AND account_id = ?2 AND song_id = ?3",
                params![scope.server_id, scope.account_id, scope.song_id],
            )?;
            return Ok(());
        }
        self.connection.execute(
            "INSERT OR REPLACE INTO lyrics_bindings VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                scope.server_id,
                scope.account_id,
                scope.song_id,
                scope.media_version,
                binding.selection_text()?,
                binding.offset_ms
            ],
        )?;
        Ok(())
    }

    /// List bindings in a stable order for export.
    pub fn lyrics_bindings(
        &self,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<(Scope, LyricsBinding)>, StoreError> {
        let mut statement = self.connection.prepare_cached(
            "SELECT server_id, account_id, song_id, media_version, selection, offset_ms
             FROM lyrics_bindings ORDER BY server_id, account_id, song_id LIMIT ?1 OFFSET ?2",
        )?;
        let rows = statement.query_map([limit.min(MAX_PAGE), offset], |row| {
            Ok((
                Scope {
                    server_id: row.get(0)?,
                    account_id: row.get(1)?,
                    song_id: row.get(2)?,
                    media_version: row.get(3)?,
                },
                row.get(4)?,
                row.get(5)?,
            ))
        })?;
        rows.map(|row| {
            let (scope, selection, offset_ms) = row?;
            Ok((scope, binding(selection, offset_ms)?))
        })
        .collect()
    }
}

fn binding(selection: Option<String>, offset_ms: Option<f64>) -> Result<LyricsBinding, StoreError> {
    Ok(LyricsBinding {
        selection: selection
            .map(|text| serde_json::from_str(&text))
            .transpose()?,
        offset_ms,
    })
}

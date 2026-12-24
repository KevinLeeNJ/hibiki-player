use super::{GenreCount, SubGenreScore, TrackClassification};
use crate::local_library::check_non_empty;
use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};

fn row_to_classification(
    library_id: &str,
    row: &rusqlite::Row<'_>,
) -> Result<TrackClassification, StoreError> {
    let sub_json: String = row.get(4)?;
    let sub_genres: Vec<SubGenreScore> = serde_json::from_str(&sub_json)?;
    Ok(TrackClassification {
        library_id: library_id.to_string(),
        track_id: row.get(0)?,
        model_version: row.get(1)?,
        primary_genre: row.get(2)?,
        primary_score: row.get::<_, f64>(3)? as f32,
        sub_genres,
        language: row.get(5)?,
        language_source: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

impl Store {
    pub fn upsert_track_classification(
        &mut self,
        item: &TrackClassification,
    ) -> Result<(), StoreError> {
        self.upsert_track_classifications_batch(std::slice::from_ref(item))
    }

    pub fn upsert_track_classifications_batch(
        &mut self,
        items: &[TrackClassification],
    ) -> Result<(), StoreError> {
        if items.is_empty() {
            return Ok(());
        }
        let tx = self.connection.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO track_classifications (
                    library_id, track_id, model_version, primary_genre, primary_score,
                    sub_genres_json, language, language_source, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(library_id, track_id) DO UPDATE SET
                    model_version = excluded.model_version,
                    primary_genre = excluded.primary_genre,
                    primary_score = excluded.primary_score,
                    sub_genres_json = excluded.sub_genres_json,
                    language = excluded.language,
                    language_source = excluded.language_source,
                    updated_at = excluded.updated_at",
            )?;
            for item in items {
                check_non_empty(&item.library_id, "library_id is required")?;
                check_non_empty(&item.track_id, "track_id is required")?;
                check_non_empty(&item.model_version, "model_version is required")?;
                if item.primary_genre.trim().is_empty() && item.language.is_none() {
                    return Err(StoreError::InvalidInput(
                        "primary_genre or language is required",
                    ));
                }
                let sub_json = serde_json::to_string(&item.sub_genres)?;
                stmt.execute(params![
                    item.library_id,
                    item.track_id,
                    item.model_version,
                    item.primary_genre,
                    f64::from(item.primary_score),
                    sub_json,
                    item.language,
                    item.language_source,
                    item.updated_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn get_track_classification(
        &self,
        library_id: &str,
        track_id: &str,
    ) -> Result<Option<TrackClassification>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(track_id, "track_id is required")?;
        let row = self
            .connection
            .query_row(
                "SELECT track_id, model_version, primary_genre, primary_score,
                        sub_genres_json, language, language_source, updated_at
                 FROM track_classifications
                 WHERE library_id = ?1 AND track_id = ?2",
                params![library_id, track_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, f64>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, Option<String>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, i64>(7)?,
                    ))
                },
            )
            .optional()?;
        match row {
            Some((
                track_id,
                model_version,
                primary_genre,
                primary_score,
                sub_json,
                language,
                language_source,
                updated_at,
            )) => Ok(Some(TrackClassification {
                library_id: library_id.to_string(),
                track_id,
                model_version,
                primary_genre,
                primary_score: primary_score as f32,
                sub_genres: serde_json::from_str(&sub_json)?,
                language,
                language_source,
                updated_at,
            })),
            None => Ok(None),
        }
    }

    pub fn list_track_classifications(
        &self,
        library_id: &str,
    ) -> Result<Vec<TrackClassification>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT track_id, model_version, primary_genre, primary_score,
                    sub_genres_json, language, language_source, updated_at
             FROM track_classifications
             WHERE library_id = ?1",
        )?;
        let mut rows = stmt.query(params![library_id])?;
        let mut out = Vec::new();
        while let Some(row) = rows.next()? {
            out.push(row_to_classification(library_id, row)?);
        }
        Ok(out)
    }

    /// Aggregates primary genre track counts for the local library, ordered descending by count.
    pub fn aggregate_classification_genres(
        &self,
        library_id: &str,
    ) -> Result<Vec<GenreCount>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT primary_genre, COUNT(*) AS cnt
             FROM track_classifications
             WHERE library_id = ?1 AND primary_genre <> ''
             GROUP BY primary_genre
             ORDER BY cnt DESC, primary_genre ASC",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok(GenreCount {
                genre_id: row.get(0)?,
                track_count: row.get::<_, i64>(1)? as usize,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(StoreError::from)
    }

    pub fn delete_track_classifications(
        &mut self,
        library_id: &str,
        track_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.delete_by_track_ids(
            library_id,
            track_ids,
            &["DELETE FROM track_classifications WHERE library_id = ?1 AND track_id = ?2"],
        )
    }
}

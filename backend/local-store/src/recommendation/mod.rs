mod classifications;
mod embeddings;
mod events;
mod quantize;
mod remote_tracks;

#[cfg(test)]
mod tests;

pub use events::{
    PlaybackEventInput, PLAYBACK_EVENT_MAX_ROWS, PLAYBACK_EVENT_RETENTION_DAYS, SESSION_GAP_MS,
};
pub use quantize::{dequantize_i8, l2_normalize, quantize_i8, QuantizedVector};
pub use remote_tracks::RemoteTrackRecord;

use crate::local_library::{check_non_empty, row_to_track, LocalTrack, TRACK_SELECT_SQL};
use crate::{Store, StoreError};
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq)]
pub struct TrackEmbeddingRecord {
    pub library_id: String,
    pub track_id: String,
    pub model_version: String,
    pub file_fingerprint: String,
    pub vector: QuantizedVector,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Item2VecEmbeddingRecord {
    pub library_id: String,
    pub track_id: String,
    pub model_version: String,
    pub vector: QuantizedVector,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubGenreScore {
    pub id: String,
    pub score: f32,
}

pub const CLASSIFICATION_SOURCE_MODEL: &str = "model";
pub const CLASSIFICATION_SOURCE_ONLINE: &str = "online";
pub const CLASSIFICATION_SOURCE_TAG: &str = "tag";
pub const CLASSIFICATION_SOURCE_USER: &str = "user";

fn default_classification_source() -> String {
    CLASSIFICATION_SOURCE_ONLINE.to_string()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackClassification {
    pub library_id: String,
    pub track_id: String,
    pub model_version: String,
    pub primary_genre: String,
    pub primary_score: f32,
    pub sub_genres: Vec<SubGenreScore>,
    pub language: Option<String>,
    pub language_source: Option<String>,
    #[serde(default = "default_classification_source")]
    pub source: String,
    #[serde(default)]
    pub is_locked: bool,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenreCount {
    pub genre_id: String,
    pub track_count: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackEventType {
    Complete,
    SkipEarly,
    Skip,
    Repeat,
}

impl PlaybackEventType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Complete => "complete",
            Self::SkipEarly => "skip_early",
            Self::Skip => "skip",
            Self::Repeat => "repeat",
        }
    }

    pub fn parse(value: &str) -> Result<Self, StoreError> {
        match value.trim() {
            "complete" => Ok(Self::Complete),
            "skip_early" => Ok(Self::SkipEarly),
            "skip" => Ok(Self::Skip),
            "repeat" => Ok(Self::Repeat),
            _ => Err(StoreError::InvalidInput("unsupported playback event type")),
        }
    }

    pub fn is_positive(self) -> bool {
        matches!(self, Self::Complete | Self::Repeat)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackEvent {
    pub id: i64,
    pub library_id: String,
    pub session_id: String,
    pub track_id: String,
    pub played_ms: i64,
    pub duration_ms: i64,
    pub event_type: PlaybackEventType,
    pub created_at: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackPlaybackStats {
    pub complete_count: u64,
    pub repeat_count: u64,
    pub skip_early_count: u64,
    pub skip_count: u64,
    pub recent_played_at: Option<i64>,
    pub last_skip_early_at: Option<i64>,
    pub recent_skip_early_streak: u32,
}

impl Store {
    pub(super) fn delete_by_track_ids(
        &mut self,
        library_id: &str,
        track_ids: &[String],
        sqls: &[&str],
    ) -> Result<usize, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        if track_ids.is_empty() {
            return Ok(0);
        }
        let tx = self.connection.transaction()?;
        let mut deleted = 0usize;
        for sql in sqls {
            let mut stmt = tx.prepare_cached(sql)?;
            for tid in track_ids {
                deleted += stmt.execute(params![library_id, tid])?;
            }
        }
        tx.commit()?;
        Ok(deleted)
    }

    /// Removes all recommendation artifacts (embeddings, classifications, playback events)
    /// belonging to deleted tracks in a single transaction.
    pub fn delete_recommendation_data_for_tracks(
        &mut self,
        library_id: &str,
        track_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.delete_by_track_ids(
            library_id,
            track_ids,
            &[
                "DELETE FROM track_embeddings WHERE library_id = ?1 AND track_id = ?2",
                "DELETE FROM item2vec_embeddings WHERE library_id = ?1 AND track_id = ?2",
                "DELETE FROM track_classifications WHERE library_id = ?1 AND track_id = ?2",
                "DELETE FROM playback_events WHERE library_id = ?1 AND track_id = ?2",
            ],
        )
    }

    /// Loads all tracks and their user data for recommendation scoring.
    /// Falls back to `remote_tracks` when `local_tracks` has no entries for `library_id`.
    pub fn list_tracks_for_recommendation(
        &self,
        library_id: &str,
    ) -> Result<Vec<LocalTrack>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let sql = format!("{TRACK_SELECT_SQL} WHERE t.library_id = ?1");
        let mut stmt = self.connection.prepare(&sql)?;
        let rows = stmt.query_map(params![library_id], row_to_track)?;
        let local = rows.collect::<Result<Vec<_>, _>>()?;
        if !local.is_empty() {
            return Ok(local);
        }
        let remote = self.list_remote_tracks(library_id)?;
        Ok(remote
            .into_iter()
            .map(RemoteTrackRecord::into_local_track)
            .collect())
    }
}

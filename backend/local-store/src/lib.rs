//! Account-scoped local data that has to survive restarts and the M3 host change.

pub mod cache_cleanup;
pub mod cover_cache;
mod error;
pub mod local_library;
mod loudness;
mod lyrics_bindings;
mod lyrics_cache;
pub mod metadata_cache;
mod migrations;
mod model;
pub mod recommendation;
pub mod server_cache;
pub mod user_sources;
mod waveform;

pub use cache_cleanup::{EntityMetadataRef, OrphanedEntityRef};
pub use cover_cache::{CoverCacheRecord, CoverCacheStore};
pub use error::StoreError;
pub use local_library::{
    local_artist_id, split_artist_names, track_all_artist_refs, track_artist_refs, LocalAlbum,
    LocalAlbumDetail, LocalArtist, LocalArtistDetail, LocalArtistRef, LocalCover,
    LocalDirCacheEntry, LocalFolder, LocalFolderView, LocalGenre, LocalLibraryFolder,
    LocalPlayQueue, LocalPlaylist, LocalPlaylistDetail, LocalSearchResult, LocalTrack,
    LocalTrackFingerprint, LocalTrackPageParams, PageResult,
};
pub use loudness::CachedTrackLoudness;
pub use metadata_cache::MetadataCacheEntry;
pub use model::{LyricsBinding, LyricsCacheEntry, Scope};
pub use recommendation::{
    dequantize_i8, l2_normalize, quantize_i8, GenreCount, Item2VecEmbeddingRecord, PlaybackEvent,
    PlaybackEventInput, PlaybackEventType, QuantizedVector, RemoteTrackRecord, SubGenreScore,
    TrackClassification, TrackEmbeddingRecord, TrackPlaybackStats, CLASSIFICATION_SOURCE_MODEL,
    CLASSIFICATION_SOURCE_ONLINE, CLASSIFICATION_SOURCE_TAG, CLASSIFICATION_SOURCE_USER,
};
pub use server_cache::{ServerApiCacheEntry, ServerLyricsCacheEntry, ServerSyncResult};
pub use user_sources::UserSourceRecord;

use rusqlite::Connection;
use std::path::Path;
use std::time::Duration;

/// Shorter than the host request timeout, so a locked database is reported instead of
/// making the host treat the whole backend as hung.
const BUSY_TIMEOUT: Duration = Duration::from_millis(1000);

pub struct Store {
    connection: Connection,
}

impl Store {
    /// Open or create the database, backing it up before any schema upgrade.
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        if !path.is_absolute() {
            return Err(StoreError::InvalidInput("database path must be absolute"));
        }
        let mut connection = Connection::open(path)?;
        connection.busy_timeout(BUSY_TIMEOUT)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        migrations::run(&mut connection, path)?;
        Ok(Self { connection })
    }
}

#[cfg(test)]
mod tests;

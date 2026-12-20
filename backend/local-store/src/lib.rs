//! Account-scoped local data that has to survive restarts and the M3 host change.

mod error;
pub mod local_library;
mod lyrics_bindings;
mod lyrics_cache;
mod migrations;
mod model;
mod waveform;

pub use error::StoreError;
pub use local_library::{
    LocalAlbum, LocalAlbumDetail, LocalArtist, LocalArtistDetail, LocalCover, LocalFolder,
    LocalFolderView, LocalGenre, LocalLibraryFolder, LocalPlayQueue, LocalPlaylist,
    LocalPlaylistDetail, LocalSearchResult, LocalTrack, LocalTrackFingerprint,
    LocalTrackPageParams, PageResult,
};
pub use model::{LyricsBinding, LyricsCacheEntry, Scope};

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

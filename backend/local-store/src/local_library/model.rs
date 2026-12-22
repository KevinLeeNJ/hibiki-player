use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLibraryFolder {
    pub id: String,
    pub path: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalTrackFingerprint {
    pub id: String,
    pub path: String,
    pub mtime_ms: i64,
    pub size_bytes: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalDirCacheEntry {
    pub folder_id: String,
    pub dir_path: String,
    pub mtime_ms: i64,
    pub file_count: i64,
    pub scanned_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalCover {
    pub cover_id: String,
    pub mime_type: String,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalArtistRef {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrack {
    pub id: String,
    pub library_id: String,
    pub folder_id: String,
    pub path: String,
    pub rel_dir: String,
    pub file_name: String,
    pub mtime_ms: i64,
    pub size_bytes: i64,
    pub title: String,
    pub sort_title: String,
    pub album_id: String,
    pub album_name: String,
    pub album_sort_name: String,
    pub artist_id: String,
    pub artist_name: String,
    pub album_artist_id: String,
    pub album_artist_name: String,
    #[serde(default)]
    pub artists: Vec<LocalArtistRef>,
    #[serde(default)]
    pub album_artists: Vec<LocalArtistRef>,
    pub genre: Option<String>,
    pub genres: Vec<String>,
    pub year: Option<i64>,
    pub release_date: Option<String>,
    pub track_number: i64,
    pub disc_number: i64,
    pub disc_subtitle: Option<String>,
    pub duration_ms: i64,
    pub bit_rate: i64,
    pub sample_rate: Option<i64>,
    pub bit_depth: Option<i64>,
    pub channels: Option<i64>,
    pub codec: Option<String>,
    pub container: Option<String>,
    pub bpm: Option<i64>,
    pub comment: Option<String>,
    pub compilation: bool,
    pub rg_track_gain: Option<f64>,
    pub rg_track_peak: Option<f64>,
    pub rg_album_gain: Option<f64>,
    pub rg_album_peak: Option<f64>,
    pub lyrics: Option<String>,
    pub cover_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub favorite: bool,
    pub starred_at: Option<i64>,
    pub rating: Option<i64>,
    pub rated_at: Option<i64>,
    pub play_count: i64,
    pub last_played_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAlbum {
    pub id: String,
    pub name: String,
    pub sort_name: String,
    pub album_artist_id: String,
    pub album_artist_name: String,
    #[serde(default)]
    pub artists: Vec<LocalArtistRef>,
    #[serde(default)]
    pub album_artists: Vec<LocalArtistRef>,
    pub genre: Option<String>,
    pub genres: Vec<String>,
    pub year: Option<i64>,
    pub release_date: Option<String>,
    pub duration_ms: i64,
    pub song_count: i64,
    pub size_bytes: i64,
    pub cover_id: Option<String>,
    pub compilation: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub favorite: bool,
    pub starred_at: Option<i64>,
    pub rating: Option<i64>,
    pub rated_at: Option<i64>,
    pub play_count: i64,
    pub last_played_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAlbumDetail {
    #[serde(flatten)]
    pub album: LocalAlbum,
    pub songs: Vec<LocalTrack>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalArtist {
    pub id: String,
    pub name: String,
    pub album_count: i64,
    pub song_count: i64,
    pub duration_ms: i64,
    pub cover_id: Option<String>,
    pub favorite: bool,
    pub starred_at: Option<i64>,
    pub rating: Option<i64>,
    pub rated_at: Option<i64>,
    pub play_count: i64,
    pub last_played_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalArtistDetail {
    #[serde(flatten)]
    pub artist: LocalArtist,
    pub albums: Vec<LocalAlbum>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalGenre {
    pub id: String,
    pub name: String,
    pub album_count: i64,
    pub song_count: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFolder {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFolderView {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub folders: Vec<LocalFolder>,
    pub songs: Vec<LocalTrack>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPlaylist {
    pub id: String,
    pub name: String,
    pub comment: Option<String>,
    pub public: bool,
    pub song_count: i64,
    pub duration_ms: i64,
    pub size_bytes: i64,
    pub cover_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPlaylistDetail {
    #[serde(flatten)]
    pub playlist: LocalPlaylist,
    pub songs: Vec<LocalTrack>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPlayQueue {
    pub current_index: i64,
    pub position_ms: i64,
    pub updated_at: i64,
    pub songs: Vec<LocalTrack>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSearchResult {
    pub albums: Vec<LocalAlbum>,
    pub album_artists: Vec<LocalArtist>,
    pub songs: Vec<LocalTrack>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageResult<T> {
    pub items: Vec<T>,
    pub start_index: usize,
    pub total_record_count: usize,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrackPageParams {
    #[serde(default)]
    pub start_index: usize,
    pub limit: Option<usize>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub search_term: Option<String>,
    pub favorite: Option<bool>,
    #[serde(default)]
    pub genre_ids: Vec<String>,
    #[serde(default)]
    pub artist_ids: Vec<String>,
    #[serde(default)]
    pub album_ids: Vec<String>,
    #[serde(default)]
    pub music_folder_ids: Vec<String>,
    pub min_year: Option<i64>,
    pub max_year: Option<i64>,
}

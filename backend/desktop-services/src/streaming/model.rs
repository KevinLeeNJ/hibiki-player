use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StreamingPlatform {
    Wy,
    Tx,
    Kg,
    Bili,
}

impl StreamingPlatform {
    pub const ALL: [Self; 4] = [Self::Wy, Self::Tx, Self::Kg, Self::Bili];

    pub fn code(self) -> &'static str {
        match self {
            Self::Wy => "wy",
            Self::Tx => "tx",
            Self::Kg => "kg",
            Self::Bili => "bili",
        }
    }

    pub fn from_code(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "wy" | "netease" => Some(Self::Wy),
            "tx" | "qq" | "qqmusic" => Some(Self::Tx),
            "kg" | "kugou" => Some(Self::Kg),
            "bili" | "bilibili" => Some(Self::Bili),
            _ => None,
        }
    }

    pub const ACCOUNT_PLATFORMS: [Self; 4] = [Self::Wy, Self::Tx, Self::Kg, Self::Bili];
    pub const MUSIC_ACCOUNT_PLATFORMS: [Self; 3] = [Self::Wy, Self::Tx, Self::Kg];

    pub fn supports_account(self) -> bool {
        matches!(self, Self::Wy | Self::Tx | Self::Kg | Self::Bili)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingQuality {
    pub label: String,
    pub format: Option<String>,
    pub bitrate_kbps: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingTrack {
    pub platform: StreamingPlatform,
    pub id: String,
    pub title: String,
    pub clean_title: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    pub artists: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub artist_ids: Vec<String>,
    pub album: Option<String>,
    pub album_id: Option<String>,
    pub duration_ms: Option<u64>,
    pub cover_url: Option<String>,
    pub year: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_date: Option<String>,
    pub track_number: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub genres: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub qualities: Vec<StreamingQuality>,
    pub page_count: Option<u32>,
    pub web_url: Option<String>,
    #[serde(default)]
    pub extra: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<f32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformError {
    pub platform: StreamingPlatform,
    pub message: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingSearchRequest {
    pub query: String,
    #[serde(default = "default_platform")]
    pub platform: String,
    #[serde(default)]
    pub platforms: Option<Vec<StreamingPlatform>>,
    #[serde(default = "default_page")]
    pub page: u32,
    #[serde(default = "default_limit")]
    pub limit: u32,
    #[serde(default = "default_true")]
    pub music_only: bool,
}

fn default_platform() -> String {
    "all".into()
}
fn default_page() -> u32 {
    1
}
fn default_limit() -> u32 {
    20
}
fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingSearchResponse {
    pub items: Vec<StreamingTrack>,
    pub errors: Vec<PlatformError>,
    pub has_more: bool,
    pub page: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingQrCode {
    pub platform: StreamingPlatform,
    pub url: String,
    pub qrcode_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_base64: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingAccountStatus {
    pub platform: StreamingPlatform,
    pub logged_in: bool,
    pub username: Option<String>,
    pub user_id: Option<String>,
    pub avatar_url: Option<String>,
    pub is_vip: bool,
    pub vip_label: Option<String>,
}

impl StreamingAccountStatus {
    pub fn logged_out(platform: StreamingPlatform) -> Self {
        Self {
            platform,
            logged_in: false,
            username: None,
            user_id: None,
            avatar_url: None,
            is_vip: false,
            vip_label: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingQrPollResult {
    pub status: String,
    pub message: String,
    pub auth: Option<StreamingAccountStatus>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedPlayUrl {
    pub url: String,
    pub backup_urls: Vec<String>,
    pub headers: HashMap<String, String>,
    pub quality: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codec: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    pub is_trial: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trial_duration_ms: Option<u64>,
    pub source: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingPlaylist {
    pub platform: StreamingPlatform,
    pub id: String,
    pub name: String,
    pub cover_url: Option<String>,
    pub track_count: u32,
    pub is_liked: bool,
    pub creator: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingPlaylistDetail {
    pub playlist: StreamingPlaylist,
    pub tracks: Vec<StreamingTrack>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingScrobbleRequest {
    pub title: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub source_platform: Option<StreamingPlatform>,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub bvid: Option<String>,
    #[serde(default)]
    pub cid: Option<u64>,
    #[serde(default)]
    pub played_secs: u64,
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingScrobbleResult {
    pub platform: StreamingPlatform,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub unmatched: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BilibiliPage {
    pub cid: u64,
    pub page: u32,
    pub part: String,
    pub duration_secs: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BilibiliPlayUrl {
    pub url: String,
    pub backup_urls: Vec<String>,
    pub cid: u64,
    pub quality_id: u32,
    pub quality_label: String,
    pub codec: String,
    pub mime_type: String,
    pub bandwidth: u64,
    pub duration_secs: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SongAnchorHint {
    pub title: String,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataEnrichRequest {
    pub entity_type: String,
    pub name: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub sample_songs: Vec<SongAnchorHint>,
    #[serde(default)]
    pub enabled_platforms: Vec<String>,
    #[serde(default)]
    pub missing_fields: Vec<String>,
    pub lastfm_api_key: Option<String>,
    #[serde(default)]
    pub force_refresh: bool,
    #[serde(default)]
    pub library_id: Option<String>,
    #[serde(default)]
    pub track_id: Option<String>,
    #[serde(default)]
    pub embedded_genres: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrichedMetadata {
    pub image_url: Option<String>,
    pub year: Option<i32>,
    pub release_date: Option<String>,
    pub track_count: Option<u32>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub description: Option<String>,
    pub genres: Vec<String>,
    #[serde(default)]
    pub language: Option<String>,
    pub record_label: Option<String>,
    pub mbz_id: Option<String>,
    #[serde(default)]
    pub artists: Vec<String>,
    #[serde(default)]
    pub album_name: Option<String>,
    pub source_platform: Option<String>,
    #[serde(default)]
    pub platform_ids: HashMap<String, String>,
    #[serde(default)]
    pub track_numbers: HashMap<String, u32>,
    #[serde(default)]
    pub field_sources: HashMap<String, String>,
    #[serde(default)]
    pub queried_platforms: Vec<String>,
    #[serde(default)]
    pub sample_songs_upgraded: bool,
    #[serde(default)]
    pub genres_checked: bool,
    #[serde(default)]
    pub from_cache: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingArtist {
    pub platform: StreamingPlatform,
    pub id: String,
    pub name: String,
    pub image_url: Option<String>,
    pub web_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingAlbum {
    pub platform: StreamingPlatform,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub artists: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub artist_ids: Vec<String>,
    pub cover_url: Option<String>,
    pub year: Option<i32>,
    pub release_date: Option<String>,
    pub song_count: Option<u32>,
    pub duration_ms: Option<u64>,
    pub release_type: Option<String>,
    pub record_label: Option<String>,
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub genres: Vec<String>,
    pub web_url: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingSimilarRequest {
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(default)]
    pub track_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub platforms: Option<Vec<StreamingPlatform>>,
    #[serde(default = "default_discover_limit")]
    pub limit: u32,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingArtistRequest {
    pub name: String,
    #[serde(default)]
    pub platforms: Option<Vec<StreamingPlatform>>,
    #[serde(default = "default_discover_limit")]
    pub limit: u32,
    #[serde(default)]
    pub lastfm_api_key: Option<String>,
}

fn default_discover_limit() -> u32 {
    20
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingTracksResponse {
    pub items: Vec<StreamingTrack>,
    pub errors: Vec<PlatformError>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingArtistsResponse {
    pub items: Vec<StreamingArtist>,
    pub errors: Vec<PlatformError>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingArtistDetailRequest {
    #[serde(default)]
    pub platform: Option<StreamingPlatform>,
    #[serde(default)]
    pub artist_id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub platforms: Option<Vec<StreamingPlatform>>,
    #[serde(default)]
    pub lastfm_api_key: Option<String>,
    #[serde(default = "default_discover_limit")]
    pub limit: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingArtistDetailResponse {
    pub artist: StreamingArtist,
    pub description: Option<String>,
    #[serde(default)]
    pub genres: Vec<String>,
    pub album_count: Option<u32>,
    pub song_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform_album_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform_song_count: Option<u32>,
    pub albums: Vec<StreamingAlbum>,
    pub top_songs: Vec<StreamingTrack>,
    pub related_artists: Vec<StreamingArtist>,
    #[serde(default)]
    pub platform_ids: HashMap<String, String>,
    pub errors: Vec<PlatformError>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingArtistAlbumsRequest {
    #[serde(default)]
    pub platform: Option<StreamingPlatform>,
    #[serde(default)]
    pub artist_id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub platforms: Option<Vec<StreamingPlatform>>,
    #[serde(default = "default_discover_limit")]
    pub limit: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingAlbumsResponse {
    pub items: Vec<StreamingAlbum>,
    pub errors: Vec<PlatformError>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingAlbumDetailRequest {
    pub platform: StreamingPlatform,
    pub album_id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub platforms: Option<Vec<StreamingPlatform>>,
    #[serde(default)]
    pub lastfm_api_key: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamingAlbumDetailResponse {
    pub album: StreamingAlbum,
    pub songs: Vec<StreamingTrack>,
    pub errors: Vec<PlatformError>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataCachedGenresItem {
    pub name: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub enabled_platforms: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataCachedGenresRequest {
    #[serde(default)]
    pub items: Vec<MetadataCachedGenresItem>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataCachedGenresResponse {
    pub items: Vec<Vec<String>>,
}

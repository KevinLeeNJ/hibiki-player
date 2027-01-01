use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum LyricSource {
    #[serde(rename = "Bilibili")]
    Bilibili,
    #[serde(rename = "Genius")]
    Genius,
    #[serde(rename = "Kugou")]
    Kugou,
    #[serde(rename = "lrclib.net")]
    LrcLib,
    #[serde(rename = "NetEase")]
    NetEase,
    #[serde(rename = "QQ Music")]
    QqMusic,
    #[serde(rename = "SimpMusic")]
    SimpMusic,
}

impl LyricSource {
    /// Searchable music-platform lyric providers (excludes video subtitle fallback).
    pub const ALL: [Self; 6] = [
        Self::Genius,
        Self::Kugou,
        Self::LrcLib,
        Self::NetEase,
        Self::QqMusic,
        Self::SimpMusic,
    ];
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricSearchQuery {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InternetProviderLyricSearchResponse {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    pub artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    pub id: String,
    pub is_sync: Option<bool>,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<f64>,
    pub source: LyricSource,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedWordCue {
    pub end_ms: i64,
    pub start_ms: i64,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedCueLine {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    pub end_ms: i64,
    pub index: usize,
    pub start_ms: i64,
    pub value: String,
    pub words: Vec<SyncedWordCue>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynchronizedLyricLine {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cue_lines: Option<Vec<SyncedCueLine>>,
    pub start_ms: i64,
    pub text: String,
}

pub type SynchronizedLyrics = Vec<SynchronizedLyricLine>;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum LyricsResponse {
    Synced(SynchronizedLyrics),
    Unsynced(String),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullLyricsMetadata {
    pub artist: String,
    pub lyrics: LyricsResponse,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_confidence: Option<f64>,
    pub name: String,
    pub offset_ms: Option<i64>,
    pub remote: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    pub source: LyricSource,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timing_granularity: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderLyricsResult {
    pub lyrics: FullLyricsMetadata,
    pub romanization: Option<SynchronizedLyrics>,
    pub translation: Option<SynchronizedLyrics>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsFetchOptions {
    pub fetch_romanization: bool,
    pub fetch_translation: bool,
    pub ignore_title_translation: bool,
    pub sources: Vec<LyricSource>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsArtistRef {
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsSongMetadata {
    pub album: Option<String>,
    pub album_artist_name: String,
    pub artist_name: String,
    pub artists: Vec<LyricsArtistRef>,
    pub duration: f64,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricGetQuery {
    pub remote_song_id: String,
    pub remote_source: LyricSource,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLyricsAutoResult {
    pub fallbacks: Vec<InternetProviderLyricSearchResponse>,
    pub result: Option<ProviderLyricsResult>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ParsedLyrics {
    pub lines: SynchronizedLyrics,
    pub romanization: Option<SynchronizedLyrics>,
    pub translation: Option<SynchronizedLyrics>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TimedTextEntry {
    pub start_ms: i64,
    pub text: String,
}

use crate::lyrics::matching::order_search_results;
use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource, ProviderLyricsResult,
};
use crate::lyrics::parsers::parse_lrc;
use crate::lyrics::providers::{build_provider_result, BuildResultArgs};
use serde::Deserialize;
use std::time::Duration;

const API_URL: &str = "https://api-lyrics.simpmusic.org/v1";
const TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimpMusicSearchResp {
    data: Option<Vec<SimpMusicItem>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimpMusicItem {
    artist_name: String,
    duration_seconds: Option<f64>,
    plain_lyric: Option<String>,
    song_title: String,
    synced_lyrics: Option<String>,
    video_id: String,
}

pub async fn search(
    client: &reqwest::Client,
    params: &LyricSearchQuery,
) -> Option<Vec<InternetProviderLyricSearchResponse>> {
    let name = params.name.as_deref().filter(|s| !s.is_empty())?;
    let resp = client
        .get(format!("{API_URL}/search"))
        .timeout(TIMEOUT)
        .query(&[("q", name)])
        .send()
        .await
        .ok()?
        .json::<SimpMusicSearchResp>()
        .await
        .ok()?;
    let results: Vec<InternetProviderLyricSearchResponse> = resp
        .data?
        .into_iter()
        .map(|s| InternetProviderLyricSearchResponse {
            artist: s.artist_name,
            duration: s.duration_seconds,
            id: s.video_id,
            is_sync: Some(s.synced_lyrics.as_deref().is_some_and(|l| !l.is_empty())),
            name: s.song_title,
            score: None,
            source: LyricSource::SimpMusic,
        })
        .collect();
    Some(order_search_results(params, &results))
}

pub async fn fetch(client: &reqwest::Client, song_id: &str) -> Option<ProviderLyricsResult> {
    let resp = client
        .get(format!("{API_URL}/{song_id}"))
        .timeout(TIMEOUT)
        .send()
        .await
        .ok()?
        .json::<SimpMusicSearchResp>()
        .await
        .ok()?;
    let first = resp.data?.into_iter().next()?;
    let raw_text = first
        .synced_lyrics
        .filter(|s| !s.is_empty())
        .or_else(|| first.plain_lyric.filter(|s| !s.is_empty()))?;
    Some(build_provider_result(BuildResultArgs {
        artist: String::new(),
        match_confidence: None,
        name: String::new(),
        offset_ms: None,
        parsed: parse_lrc(&raw_text, None, None),
        raw_text,
        remote_id: song_id.to_string(),
        source: LyricSource::SimpMusic,
        source_format: "lrc",
    }))
}

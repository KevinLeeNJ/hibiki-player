use crate::lyrics::matching::order_search_results;
use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource, ProviderLyricsResult,
};
use crate::lyrics::parsers::parse_lrc;
use crate::lyrics::providers::{build_provider_result, BuildResultArgs};
use serde::Deserialize;
use std::time::Duration;

const FETCH_URL: &str = "https://lrclib.net/api/get";
const SEARCH_URL: &str = "https://lrclib.net/api/search";
const TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrcLibItem {
    artist_name: String,
    duration: Option<f64>,
    id: i64,
    name: String,
    plain_lyrics: Option<String>,
    synced_lyrics: Option<String>,
}

pub async fn search(
    client: &reqwest::Client,
    params: &LyricSearchQuery,
) -> Option<Vec<InternetProviderLyricSearchResponse>> {
    if params.name.is_none() && params.artist.is_none() {
        return None;
    }
    let query = format!(
        "{} {}",
        params.name.as_deref().unwrap_or(""),
        params.artist.as_deref().unwrap_or("")
    );
    let items = client
        .get(SEARCH_URL)
        .timeout(TIMEOUT)
        .query(&[("q", query.as_str())])
        .send()
        .await
        .ok()?
        .json::<Vec<LrcLibItem>>()
        .await
        .ok()?;
    let results: Vec<InternetProviderLyricSearchResponse> = items
        .into_iter()
        .map(|s| InternetProviderLyricSearchResponse {
            artist: s.artist_name,
            duration: s.duration,
            id: s.id.to_string(),
            is_sync: Some(s.synced_lyrics.as_deref().is_some_and(|l| !l.is_empty())),
            name: s.name,
            score: None,
            source: LyricSource::LrcLib,
        })
        .collect();
    Some(order_search_results(params, &results))
}

pub async fn fetch(client: &reqwest::Client, song_id: &str) -> Option<ProviderLyricsResult> {
    let item = client
        .get(format!("{FETCH_URL}/{song_id}"))
        .timeout(TIMEOUT)
        .send()
        .await
        .ok()?
        .json::<LrcLibItem>()
        .await
        .ok()?;
    let raw_text = item
        .synced_lyrics
        .filter(|s| !s.is_empty())
        .or_else(|| item.plain_lyrics.filter(|s| !s.is_empty()))?;
    Some(build_provider_result(BuildResultArgs {
        artist: String::new(),
        match_confidence: None,
        name: String::new(),
        offset_ms: None,
        parsed: parse_lrc(&raw_text, None, None),
        raw_text,
        remote_id: song_id.to_string(),
        source: LyricSource::LrcLib,
        source_format: "lrc",
    }))
}

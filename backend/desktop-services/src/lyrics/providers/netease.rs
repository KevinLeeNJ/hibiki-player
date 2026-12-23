use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource, LyricsFetchOptions,
    ProviderLyricsResult,
};
use crate::lyrics::parsers::{parse_lrc, parse_yrc};
use crate::lyrics::providers::{build_provider_result, BuildResultArgs};
use regex::Regex;
use serde::Deserialize;
use std::sync::OnceLock;
use std::time::Duration;

const SEARCH_URL: &str = "https://music.163.com/api/cloudsearch/pc";
const LYRICS_URL: &str = "https://music.163.com/api/song/lyric";
const TIMEOUT: Duration = Duration::from_secs(8);
const COOKIE: &str = "os=pc; appver=2.10.6; channel=netease;";
const REFERER: &str = "https://music.163.com/";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

#[derive(Deserialize)]
struct SearchResp {
    result: Option<SearchResult>,
}

#[derive(Deserialize)]
struct SearchResult {
    songs: Option<Vec<NetEaseSong>>,
}

#[derive(Deserialize)]
struct NetEaseSong {
    #[serde(default)]
    alia: Option<Vec<String>>,
    ar: Option<Vec<NetEaseArtist>>,
    dt: Option<f64>,
    id: i64,
    name: String,
    #[serde(default)]
    tns: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct NetEaseArtist {
    name: String,
}

#[derive(Deserialize)]
struct LyricResp {
    lrc: Option<LyricField>,
    romalrc: Option<LyricField>,
    tlyric: Option<LyricField>,
    yrc: Option<LyricField>,
}

#[derive(Deserialize)]
struct LyricField {
    lyric: Option<String>,
}

fn word_timing_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\(\d+,\d+,\d+\)").expect("yrc word marker"))
}

pub async fn search(
    client: &reqwest::Client,
    params: &LyricSearchQuery,
) -> Option<Vec<InternetProviderLyricSearchResponse>> {
    let query: String = [params.artist.as_deref(), params.name.as_deref()]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if query.is_empty() {
        return None;
    }
    let resp = client
        .post(SEARCH_URL)
        .timeout(TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", USER_AGENT)
        .form(&[("limit", "5"), ("s", query.as_str()), ("type", "1")])
        .send()
        .await
        .ok()?
        .json::<SearchResp>()
        .await
        .ok()?;
    let songs = resp.result.and_then(|r| r.songs).unwrap_or_default();
    let results: Vec<InternetProviderLyricSearchResponse> = songs
        .into_iter()
        .map(|s| {
            let mut aliases = Vec::new();
            for list in [s.tns, s.alia].into_iter().flatten() {
                for entry in list {
                    let trimmed = entry.trim();
                    if !trimmed.is_empty()
                        && !trimmed.eq_ignore_ascii_case(s.name.trim())
                        && !aliases
                            .iter()
                            .any(|a: &String| a.eq_ignore_ascii_case(trimmed))
                    {
                        aliases.push(trimmed.to_string());
                    }
                }
            }
            InternetProviderLyricSearchResponse {
                aliases,
                artist: s
                    .ar
                    .unwrap_or_default()
                    .into_iter()
                    .map(|a| a.name)
                    .collect::<Vec<_>>()
                    .join(", "),
                duration: s.dt.filter(|&d| d > 0.0).map(|d| d / 1000.0),
                id: s.id.to_string(),
                is_sync: None,
                name: s.name,
                score: None,
                source: LyricSource::NetEase,
            }
        })
        .collect();
    Some(results)
}

pub async fn fetch(
    client: &reqwest::Client,
    remote_id: &str,
    options: &LyricsFetchOptions,
) -> Option<ProviderLyricsResult> {
    let data = client
        .get(LYRICS_URL)
        .timeout(TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", USER_AGENT)
        .query(&[
            ("id", remote_id),
            ("kv", "1"),
            ("lv", "1"),
            ("rv", "-1"),
            ("tv", "-1"),
            ("yrv", "-1"),
            ("ytv", "-1"),
            ("yv", "1"),
        ])
        .send()
        .await
        .ok()?
        .json::<LyricResp>()
        .await
        .ok()?;

    let yrc = data.yrc.and_then(|f| f.lyric);
    let lrc = data.lrc.and_then(|f| f.lyric);
    let use_yrc = yrc.as_deref().is_some_and(|y| word_timing_re().is_match(y));
    let main_raw = if use_yrc { yrc? } else { lrc? };
    if main_raw.is_empty() {
        return None;
    }

    let trans = options
        .fetch_translation
        .then(|| data.tlyric.and_then(|f| f.lyric))
        .flatten();
    let roma = options
        .fetch_romanization
        .then(|| data.romalrc.and_then(|f| f.lyric))
        .flatten();
    let parsed = if use_yrc {
        parse_yrc(&main_raw, trans.as_deref(), roma.as_deref())
    } else {
        parse_lrc(&main_raw, trans.as_deref(), roma.as_deref())
    };
    Some(build_provider_result(BuildResultArgs {
        artist: String::new(),
        match_confidence: None,
        name: String::new(),
        offset_ms: None,
        parsed,
        raw_text: main_raw,
        remote_id: remote_id.to_string(),
        source: LyricSource::NetEase,
        source_format: if use_yrc { "yrc" } else { "lrc" },
    }))
}

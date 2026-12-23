use crate::lyrics::crypto::qrc_decrypt;
use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource, LyricsFetchOptions,
    ProviderLyricsResult,
};
use crate::lyrics::parsers::{parse_lrc, parse_qrc};
use crate::lyrics::providers::{build_provider_result, BuildResultArgs};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use parking_lot::Mutex;
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const API_URL: &str = "https://u.y.qq.com/cgi-bin/musicu.fcg";
const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_SONG_META_CACHE: usize = 500;

#[derive(Clone)]
struct QqSongMeta {
    album_name: String,
    interval: f64,
    singer_name: String,
    song_name: String,
}

#[derive(Default)]
struct MetaCache {
    map: HashMap<String, QqSongMeta>,
    order: VecDeque<String>,
}

impl MetaCache {
    fn put(&mut self, key: String, val: QqSongMeta) {
        if self.map.contains_key(&key) {
            self.order.retain(|k| k != &key);
        } else if self.map.len() >= MAX_SONG_META_CACHE {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            }
        }
        self.order.push_back(key.clone());
        self.map.insert(key, val);
    }

    fn get(&self, key: &str) -> Option<QqSongMeta> {
        self.map.get(key).cloned()
    }
}

fn meta_cache() -> &'static Mutex<MetaCache> {
    static CACHE: OnceLock<Mutex<MetaCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(MetaCache::default()))
}

fn qrc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\(\d+,\d+(?:,\d+)?\)").expect("qrc marker"))
}

#[derive(Deserialize)]
struct QqSong {
    album: Option<QqAlbum>,
    id: i64,
    interval: Option<f64>,
    name: String,
    singer: Option<Vec<QqSinger>>,
    #[serde(default)]
    subtitle: Option<String>,
    #[serde(default)]
    title: Option<String>,
}

#[derive(Deserialize)]
struct QqAlbum {
    name: Option<String>,
}

#[derive(Deserialize)]
struct QqSinger {
    name: String,
}

async fn qq_request(
    client: &reqwest::Client,
    method: &str,
    module: &str,
    param: Value,
) -> Option<Value> {
    let body = json!({
        "comm": {
            "ct": 11,
            "cv": "1003006",
            "nettype": "NETWORK_WIFI",
            "os_ver": "15",
            "phonetype": "24122RKC7C",
            "rom": "Redmi/miro/miro:15/AE3A.240806.005/OS2.0.102.0.VOMCNXM:user/release-keys",
            "tmeAppID": "qqmusiclight",
            "udid": "0",
            "uid": "0",
            "v": "1003006"
        },
        "request": { "method": method, "module": module, "param": param }
    });
    let data = client
        .post(API_URL)
        .timeout(TIMEOUT)
        .header("Cookie", "tmeLoginType=-1;")
        .header("User-Agent", "okhttp/3.14.9")
        .json(&body)
        .send()
        .await
        .ok()?
        .json::<Value>()
        .await
        .ok()?;
    if data.get("code").and_then(Value::as_i64) != Some(0)
        || data.pointer("/request/code").and_then(Value::as_i64) != Some(0)
    {
        return None;
    }
    data.pointer("/request/data").cloned()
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
    let truncated: String = query.chars().take(60).collect();
    let search_id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis())
        .to_string();
    let data = qq_request(
        client,
        "DoSearchForQQMusicLite",
        "music.search.SearchCgiService",
        json!({
            "grp": 1,
            "highlight": 0,
            "nqc_flag": 0,
            "num_per_page": 5,
            "page_id": 1,
            "page_num": 1,
            "query": truncated,
            "remoteplace": "search.android.keyboard",
            "search_id": search_id,
            "search_type": 7
        }),
    )
    .await?;

    let songs: Vec<QqSong> = data
        .pointer("/body/item_song")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();

    let results: Vec<InternetProviderLyricSearchResponse> = songs
        .into_iter()
        .map(|s| {
            let singer_name = s
                .singer
                .unwrap_or_default()
                .into_iter()
                .map(|x| x.name)
                .collect::<Vec<_>>()
                .join(", ");
            let id = s.id.to_string();
            meta_cache().lock().put(
                id.clone(),
                QqSongMeta {
                    album_name: s.album.and_then(|a| a.name).unwrap_or_default(),
                    interval: s.interval.unwrap_or(0.0),
                    singer_name: singer_name.clone(),
                    song_name: s.name.clone(),
                },
            );
            let mut aliases = Vec::new();
            for raw in [s.subtitle, s.title].into_iter().flatten() {
                let trimmed = raw.trim();
                if !trimmed.is_empty()
                    && !trimmed.eq_ignore_ascii_case(s.name.trim())
                    && !aliases
                        .iter()
                        .any(|a: &String| a.eq_ignore_ascii_case(trimmed))
                {
                    aliases.push(trimmed.to_string());
                }
            }
            InternetProviderLyricSearchResponse {
                aliases,
                artist: singer_name,
                duration: s.interval,
                id,
                is_sync: None,
                name: s.name,
                score: None,
                source: LyricSource::QqMusic,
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
    let meta = meta_cache().lock().get(remote_id);
    let song_id_num: i64 = remote_id.parse().ok()?;
    let data = qq_request(
        client,
        "GetPlayLyricInfo",
        "music.musichallSong.PlayLyricInfo",
        json!({
            "albumName": BASE64.encode(meta.as_ref().map_or("", |m| m.album_name.as_str())),
            "crypt": 1,
            "ct": 19,
            "cv": 2111,
            "interval": meta.as_ref().map_or(0.0, |m| m.interval),
            "lrc_t": 0,
            "qrc": 1,
            "qrc_t": 0,
            "roma": i32::from(options.fetch_romanization),
            "roma_t": 0,
            "singerName": BASE64.encode(meta.as_ref().map_or("", |m| m.singer_name.as_str())),
            "songID": song_id_num,
            "songName": BASE64.encode(meta.as_ref().map_or("", |m| m.song_name.as_str())),
            "trans": i32::from(options.fetch_translation),
            "trans_t": 0,
            "type": 0
        }),
    )
    .await?;

    let main_raw = data
        .get("lyric")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .and_then(|hex| qrc_decrypt(hex).ok())?;
    let trans_raw = options
        .fetch_translation
        .then(|| {
            data.get("trans")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .and_then(|hex| qrc_decrypt(hex).ok())
        })
        .flatten();
    let roma_raw = options
        .fetch_romanization
        .then(|| {
            data.get("roma")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .and_then(|hex| qrc_decrypt(hex).ok())
        })
        .flatten();

    let is_word = qrc_word_re().is_match(&main_raw);
    let parsed = if is_word {
        parse_qrc(&main_raw, trans_raw.as_deref(), roma_raw.as_deref())
    } else {
        parse_lrc(&main_raw, trans_raw.as_deref(), roma_raw.as_deref())
    };
    Some(build_provider_result(BuildResultArgs {
        artist: meta
            .as_ref()
            .map_or_else(String::new, |m| m.singer_name.clone()),
        match_confidence: None,
        name: meta
            .as_ref()
            .map_or_else(String::new, |m| m.song_name.clone()),
        offset_ms: None,
        parsed,
        raw_text: main_raw,
        remote_id: remote_id.to_string(),
        source: LyricSource::QqMusic,
        source_format: if is_word { "qrc" } else { "lrc" },
    }))
}

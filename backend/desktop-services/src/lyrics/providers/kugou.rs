use crate::lyrics::crypto::krc_decode;
use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource, LyricsFetchOptions,
    ParsedLyrics, ProviderLyricsResult,
};
use crate::lyrics::parsers::{parse_krc, parse_lrc};
use crate::lyrics::providers::{build_provider_result, BuildResultArgs};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use md5::{Digest, Md5};
use parking_lot::Mutex;
use regex::Regex;
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SEARCH_URL: &str = "https://complexsearch.kugou.com/v2/search/song";
const LYRIC_SEARCH_URL: &str = "https://lyrics.kugou.com/v1/search";
const LYRIC_DOWNLOAD_URL: &str = "https://lyrics.kugou.com/download";
const SIGNATURE_SALT: &str = "LnT6xpN3khm36zse0QzvmgTZ3waWdRSA";
const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_META: usize = 500;
const MAX_CANDIDATES: usize = 3;

#[derive(Clone)]
struct KugouSongMeta {
    duration_ms: i64,
    keyword: String,
}

#[derive(Default)]
struct MetaCache {
    map: HashMap<String, KugouSongMeta>,
    order: VecDeque<String>,
}

impl MetaCache {
    fn put(&mut self, key: String, val: KugouSongMeta) {
        if self.map.contains_key(&key) {
            self.order.retain(|k| k != &key);
        } else if self.map.len() >= MAX_META {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            }
        }
        self.order.push_back(key.clone());
        self.map.insert(key, val);
    }

    fn get(&self, key: &str) -> Option<KugouSongMeta> {
        self.map.get(key).cloned()
    }
}

fn meta_cache() -> &'static Mutex<MetaCache> {
    static CACHE: OnceLock<Mutex<MetaCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(MetaCache::default()))
}

fn md5_hex(input: &str) -> String {
    hex::encode(Md5::digest(input.as_bytes()))
}

async fn kugou_request(
    client: &reqwest::Client,
    url: &str,
    mut params: BTreeMap<String, String>,
    module: &str,
) -> Option<Value> {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64);
    let mid = md5_hex(&ms.to_string());
    params.insert("appid".into(), "3116".into());
    params.insert("clientver".into(), "11070".into());
    if module == "SearchSong" {
        params.insert("clienttime".into(), (ms / 1000).to_string());
        params.insert("dfid".into(), "-".into());
        params.insert("iscorrection".into(), "1".into());
        params.insert("mid".into(), mid.clone());
        params.insert("platform".into(), "AndroidFilter".into());
        params.insert("token".into(), String::new());
        params.insert("userid".into(), "0".into());
        params.insert("uuid".into(), "-".into());
    }
    let payload: String = params.iter().map(|(k, v)| format!("{k}={v}")).collect();
    let sig = md5_hex(&format!("{SIGNATURE_SALT}{payload}{SIGNATURE_SALT}"));
    params.insert("signature".into(), sig);

    let send_once = || {
        let mut req = client
            .get(url)
            .timeout(TIMEOUT)
            .query(&params)
            .header("KG-CLIENTTIMEMS", ms.to_string())
            .header("KG-RC", "1")
            .header("KG-Rec", "1")
            .header("mid", &mid)
            .header(
                "User-Agent",
                format!("Android14-1070-11070-201-0-{module}-wifi"),
            );
        if module == "SearchSong" {
            req = req.header("x-router", "complexsearch.kugou.com");
        }
        req.send()
    };

    let resp = match send_once().await {
        Ok(r) => r,
        Err(e) if !e.is_timeout() => send_once().await.ok()?,
        Err(_) => return None,
    };
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    let err_code = data.get("error_code").and_then(Value::as_i64).unwrap_or(0);
    if err_code != 0 && err_code != 200 {
        return None;
    }
    Some(data)
}

#[derive(Deserialize)]
struct KugouSong {
    #[serde(rename = "Duration")]
    duration: Option<f64>,
    #[serde(rename = "FileHash")]
    file_hash: Option<String>,
    #[serde(rename = "OriSongName", default)]
    ori_song_name: Option<String>,
    #[serde(rename = "Singers")]
    singers: Option<Vec<KugouSinger>>,
    #[serde(rename = "SongName")]
    song_name: String,
    #[serde(rename = "Suffix", default)]
    suffix: Option<String>,
}

#[derive(Deserialize)]
struct KugouSinger {
    name: String,
}

#[derive(Deserialize)]
struct KugouCandidate {
    accesskey: String,
    fmt: Option<String>,
    id: Value,
    krctype: Option<i64>,
}

pub async fn search(
    client: &reqwest::Client,
    params: &LyricSearchQuery,
) -> Option<Vec<InternetProviderLyricSearchResponse>> {
    let keyword: String = [params.artist.as_deref(), params.name.as_deref()]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if keyword.is_empty() {
        return None;
    }
    let query = BTreeMap::from([
        ("keyword".into(), keyword),
        ("page".into(), "1".into()),
        ("pagesize".into(), "5".into()),
        ("sorttype".into(), "0".into()),
    ]);
    let data = kugou_request(client, SEARCH_URL, query, "SearchSong").await?;
    let songs: Vec<KugouSong> = data
        .pointer("/data/lists")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();

    let results: Vec<InternetProviderLyricSearchResponse> = songs
        .into_iter()
        .filter_map(|s| {
            let hash = s.file_hash.filter(|h| !h.is_empty())?;
            let singer = s
                .singers
                .unwrap_or_default()
                .into_iter()
                .map(|x| x.name)
                .collect::<Vec<_>>()
                .join(", ");
            meta_cache().lock().put(
                hash.clone(),
                KugouSongMeta {
                    duration_ms: (s.duration.unwrap_or(0.0) * 1000.0) as i64,
                    keyword: format!("{singer} - {}", s.song_name),
                },
            );
            let mut aliases = Vec::new();
            for raw in [s.ori_song_name, s.suffix].into_iter().flatten() {
                let trimmed = raw
                    .trim()
                    .trim_matches(|c| c == '(' || c == ')' || c == '（' || c == '）')
                    .trim();
                if !trimmed.is_empty()
                    && !trimmed.eq_ignore_ascii_case(s.song_name.trim())
                    && !aliases
                        .iter()
                        .any(|a: &String| a.eq_ignore_ascii_case(trimmed))
                {
                    aliases.push(trimmed.to_string());
                }
            }
            Some(InternetProviderLyricSearchResponse {
                aliases,
                artist: singer,
                duration: s.duration,
                id: hash,
                is_sync: None,
                name: s.song_name,
                score: None,
                source: LyricSource::Kugou,
            })
        })
        .collect();
    Some(results)
}

fn decode_download(content: &str) -> Option<(ParsedLyrics, String, &'static str)> {
    if content.is_empty() {
        return None;
    }
    if let Ok(bytes) = BASE64.decode(content.trim()) {
        if bytes.len() >= 4 && &bytes[0..4] == b"krc1" {
            let raw = krc_decode(content).ok()?;
            let parsed = parse_krc(&raw, None, None);
            return (!parsed.lines.is_empty()).then_some((parsed, raw, "krc"));
        }
        if let Ok(utf8) = String::from_utf8(bytes) {
            let stripped = utf8.trim_start_matches('\u{feff}');
            let parsed = parse_lrc(stripped, None, None);
            if !parsed.lines.is_empty() {
                return Some((parsed, stripped.to_string(), "lrc"));
            }
        }
    }
    static LRC_TAG: OnceLock<Regex> = OnceLock::new();
    let plain = content.trim_start_matches('\u{feff}');
    if LRC_TAG
        .get_or_init(|| Regex::new(r"\[\d{1,3}:\d{2}").expect("lrc"))
        .is_match(plain)
    {
        let parsed = parse_lrc(plain, None, None);
        if !parsed.lines.is_empty() {
            return Some((parsed, plain.to_string(), "lrc"));
        }
    }
    None
}

async fn download_candidate(
    client: &reqwest::Client,
    cand: &KugouCandidate,
) -> Option<(ParsedLyrics, String, &'static str)> {
    let id_str = match &cand.id {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    for fmt in ["krc", "lrc"] {
        let params = BTreeMap::from([
            ("accesskey".into(), cand.accesskey.clone()),
            ("charset".into(), "utf8".into()),
            ("client".into(), "mobi".into()),
            ("fmt".into(), fmt.into()),
            ("id".into(), id_str.clone()),
            ("ver".into(), "1".into()),
        ]);
        if let Some(dl) = kugou_request(client, LYRIC_DOWNLOAD_URL, params, "Lyric").await {
            if let Some(content) = dl.get("content").and_then(Value::as_str) {
                if let Some(decoded) = decode_download(content) {
                    return Some(decoded);
                }
            }
        }
    }
    None
}

pub async fn fetch(
    client: &reqwest::Client,
    remote_id: &str,
    options: &LyricsFetchOptions,
) -> Option<ProviderLyricsResult> {
    let meta = meta_cache().lock().get(remote_id);
    let params = BTreeMap::from([
        (
            "duration".into(),
            meta.as_ref().map_or(0, |m| m.duration_ms).to_string(),
        ),
        ("hash".into(), remote_id.to_string()),
        (
            "keyword".into(),
            meta.as_ref()
                .map_or_else(String::new, |m| m.keyword.clone()),
        ),
        ("lrctxt".into(), "1".into()),
        ("man".into(), "no".into()),
    ]);
    let found = kugou_request(client, LYRIC_SEARCH_URL, params, "Lyric").await?;
    let mut candidates: Vec<KugouCandidate> = found
        .get("candidates")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    candidates
        .sort_by_key(|c| i32::from(!(c.fmt.as_deref() == Some("krc") || c.krctype == Some(1))));

    for cand in candidates.iter().take(MAX_CANDIDATES) {
        if let Some((mut parsed, raw_text, fmt)) = download_candidate(client, cand).await {
            if !options.fetch_romanization {
                parsed.romanization = None;
            }
            if !options.fetch_translation {
                parsed.translation = None;
            }
            return Some(build_provider_result(BuildResultArgs {
                artist: String::new(),
                match_confidence: None,
                name: String::new(),
                offset_ms: None,
                parsed,
                raw_text,
                remote_id: remote_id.to_string(),
                source: LyricSource::Kugou,
                source_format: fmt,
            }));
        }
    }
    None
}

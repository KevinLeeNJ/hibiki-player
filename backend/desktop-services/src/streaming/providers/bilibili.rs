use super::{DESKTOP_UA, SEARCH_TIMEOUT};
use crate::streaming::clean::{clean_title, decode_html_entities, upgrade_https};
use crate::streaming::model::{BilibiliPage, StreamingPlatform, StreamingTrack};
use md5::{Digest, Md5};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

const NAV_URL: &str = "https://api.bilibili.com/x/web-interface/nav";
const SPI_URL: &str = "https://api.bilibili.com/x/frontend/finger/spi";
const SEARCH_URL: &str = "https://api.bilibili.com/x/web-interface/wbi/search/type";
const PAGELIST_URL: &str = "https://api.bilibili.com/x/player/pagelist";
const REFERER: &str = "https://www.bilibili.com/";
const WBI_TTL_SECS: u64 = 1800;

const MIXIN_KEY_ENC_TAB: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
    28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25,
    54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

#[derive(Default)]
struct WbiCache {
    mixin_key: String,
    buvid3: String,
    buvid4: String,
    fetched_at: u64,
}

fn cache() -> &'static Mutex<WbiCache> {
    static CACHE: OnceLock<Mutex<WbiCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(WbiCache::default()))
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

pub fn derive_mixin_key(img_key: &str, sub_key: &str) -> String {
    let raw: Vec<char> = format!("{img_key}{sub_key}").chars().collect();
    MIXIN_KEY_ENC_TAB
        .iter()
        .filter_map(|&idx| raw.get(idx).copied())
        .take(32)
        .collect()
}

pub fn sign_wbi_params(params: &[(String, String)], mixin_key: &str, wts: u64) -> String {
    let mut map = BTreeMap::new();
    for (k, v) in params {
        let filtered: String = v.chars().filter(|c| !"!'()*".contains(*c)).collect();
        map.insert(k.clone(), filtered);
    }
    map.insert("wts".into(), wts.to_string());
    let query = map
        .iter()
        .map(|(k, v)| {
            format!(
                "{}={}",
                url::form_urlencoded::byte_serialize(k.as_bytes()).collect::<String>(),
                url::form_urlencoded::byte_serialize(v.as_bytes()).collect::<String>()
            )
        })
        .collect::<Vec<_>>()
        .join("&");
    let w_rid = hex::encode(Md5::digest(format!("{query}{mixin_key}").as_bytes()));
    format!("{query}&w_rid={w_rid}")
}

fn parse_duration_mmss(raw: &str) -> Option<u64> {
    let mut total = 0u64;
    for part in raw.trim().split(':') {
        let n: u64 = part.parse().ok()?;
        total = total * 60 + n;
    }
    Some(total * 1000)
}

pub fn parse_search_response(data: &Value) -> (Vec<StreamingTrack>, bool) {
    let Some(list) = data.pointer("/data/result").and_then(Value::as_array) else {
        return (Vec::new(), false);
    };
    let num_pages = data
        .pointer("/data/numPages")
        .and_then(Value::as_u64)
        .unwrap_or(1);
    let page = data
        .pointer("/data/page")
        .and_then(Value::as_u64)
        .unwrap_or(1);
    let items: Vec<StreamingTrack> = list.iter().filter_map(parse_video_value).collect();
    (items, page < num_pages)
}

fn parse_video_value(v: &Value) -> Option<StreamingTrack> {
    let bvid = v
        .get("bvid")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())?
        .to_string();
    let raw_title = v.get("title").and_then(Value::as_str)?;
    let title = decode_html_entities(&clean_title(raw_title));
    if title.is_empty() {
        return None;
    }
    let author = v
        .get("author")
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .filter(|s| !s.is_empty())
        .into_iter()
        .collect();
    let duration_ms = v
        .get("duration")
        .and_then(Value::as_str)
        .and_then(parse_duration_mmss);
    let cover_url = upgrade_https(v.get("pic").and_then(Value::as_str).map(String::from));
    Some(StreamingTrack {
        platform: StreamingPlatform::Bili,
        clean_title: title.clone(),
        title,
        artists: author,
        artist_ids: Vec::new(),
        album: None,
        album_id: None,
        duration_ms,
        cover_url,
        year: None,
        track_number: None,
        qualities: Vec::new(),
        page_count: None,
        web_url: Some(format!("https://www.bilibili.com/video/{bvid}")),
        extra: json!({
            "bvid": bvid,
            "aid": v.get("aid").cloned().unwrap_or(Value::Null),
        }),
        id: bvid,
        score: None,
    })
}

async fn ensure_wbi_keys(
    client: &reqwest::Client,
    force: bool,
) -> Result<(String, String), String> {
    let now = now_secs();
    if !force {
        let guard = cache().lock();
        if !guard.mixin_key.is_empty() && now.saturating_sub(guard.fetched_at) < WBI_TTL_SECS {
            let cookie = if guard.buvid3.is_empty() {
                String::new()
            } else {
                format!("buvid3={}; buvid4={}", guard.buvid3, guard.buvid4)
            };
            return Ok((guard.mixin_key.clone(), cookie));
        }
    }
    let (mut b3, mut b4) = (String::new(), String::new());
    if let Ok(resp) = client
        .get(SPI_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .send()
        .await
    {
        if let Ok(json) = resp.json::<Value>().await {
            b3 = json
                .pointer("/data/b_3")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            b4 = json
                .pointer("/data/b_4")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
        }
    }
    let nav = client
        .get(NAV_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let extract_stem = |ptr: &str| -> Option<String> {
        let url = nav.pointer(ptr)?.as_str()?;
        let file = url.rsplit('/').next()?;
        Some(file.split('.').next()?.to_string())
    };
    let img_key = extract_stem("/data/wbi_img/img_url")
        .ok_or_else(|| "Bilibili WBI img_key missing".to_string())?;
    let sub_key = extract_stem("/data/wbi_img/sub_url")
        .ok_or_else(|| "Bilibili WBI sub_key missing".to_string())?;
    let mixin_key = derive_mixin_key(&img_key, &sub_key);
    let cookie = if b3.is_empty() {
        String::new()
    } else {
        format!("buvid3={b3}; buvid4={b4}")
    };
    {
        let mut guard = cache().lock();
        guard.mixin_key = mixin_key.clone();
        guard.buvid3 = b3;
        guard.buvid4 = b4;
        guard.fetched_at = now;
    }
    Ok((mixin_key, cookie))
}

pub async fn search_videos(
    client: &reqwest::Client,
    query: &str,
    page: u32,
    limit: u32,
    music_only: bool,
) -> Result<(Vec<StreamingTrack>, bool), String> {
    for attempt in 0..2 {
        let (mixin_key, cookie) = ensure_wbi_keys(client, attempt > 0).await?;
        let mut params = vec![
            ("keyword".into(), query.to_string()),
            ("page".into(), page.max(1).to_string()),
            ("page_size".into(), limit.min(30).to_string()),
            ("search_type".into(), "video".into()),
        ];
        if music_only {
            params.push(("tids".into(), "3".into()));
        }
        let signed = sign_wbi_params(&params, &mixin_key, now_secs());
        let mut req = client
            .get(format!("{SEARCH_URL}?{signed}"))
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", REFERER);
        if !cookie.is_empty() {
            req = req.header("Cookie", cookie);
        }
        let resp = req.send().await.map_err(|e| e.to_string())?;
        if resp.status().as_u16() == 412 {
            return Err("Bilibili rate limited (HTTP 412), please try again later".into());
        }
        if !resp.status().is_success() {
            return Err(format!("Bilibili HTTP {}", resp.status().as_u16()));
        }
        let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
        let code = data.get("code").and_then(Value::as_i64).unwrap_or(0);
        if (code == -352 || code == -403) && attempt == 0 {
            continue;
        }
        if code != 0 {
            return Err(format!("Bilibili API error {code}"));
        }
        return Ok(parse_search_response(&data));
    }
    Err("Bilibili WBI retry exhausted".into())
}

pub async fn fetch_pages(
    client: &reqwest::Client,
    bvid: &str,
) -> Result<Vec<BilibiliPage>, String> {
    let resp = client
        .get(PAGELIST_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .query(&[("bvid", bvid)])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Bilibili pagelist HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let Some(arr) = data.get("data").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    Ok(arr
        .iter()
        .filter_map(|p| {
            Some(BilibiliPage {
                cid: p.get("cid").and_then(Value::as_u64)?,
                page: p.get("page").and_then(Value::as_u64)? as u32,
                part: p
                    .get("part")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                duration_secs: p.get("duration").and_then(Value::as_u64).unwrap_or(0),
            })
        })
        .collect())
}

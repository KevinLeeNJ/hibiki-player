use super::{
    parse_mmss_duration_ms, send_json, send_json_opt, str_field, DESKTOP_UA, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, decode_html_entities, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    BilibiliPage, BilibiliPlayUrl, StreamingArtist, StreamingPlatform, StreamingTrack,
};
use md5::{Digest, Md5};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

const NAV_URL: &str = "https://api.bilibili.com/x/web-interface/nav";
const SPI_URL: &str = "https://api.bilibili.com/x/frontend/finger/spi";
const SEARCH_URL: &str = "https://api.bilibili.com/x/web-interface/wbi/search/type";
const PAGELIST_URL: &str = "https://api.bilibili.com/x/player/pagelist";
const PLAYURL_URL: &str = "https://api.bilibili.com/x/player/wbi/playurl";
const VIEW_URL: &str = "https://api.bilibili.com/x/web-interface/view";
const PLAYER_WBI_V2_URL: &str = "https://api.bilibili.com/x/player/wbi/v2";
const RELATED_URL: &str = "https://api.bilibili.com/x/web-interface/archive/related";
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

pub fn invalidate_wbi_cache() {
    cache().lock().fetched_at = 0;
}

fn bili_get(client: &reqwest::Client, url: &str, cookie: Option<&str>) -> reqwest::RequestBuilder {
    let mut req = client
        .get(url)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER);
    if let Some(c) = cookie.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.header("Cookie", c);
    }
    req
}

fn merge_cookies(wbi_cookie: &str, auth_cookie: Option<&str>) -> String {
    let auth = auth_cookie.map(str::trim).unwrap_or("");
    match (wbi_cookie.is_empty(), auth.is_empty()) {
        (true, true) => String::new(),
        (false, true) => wbi_cookie.to_string(),
        (true, false) => auth.to_string(),
        (false, false) => format!("{wbi_cookie}; {auth}"),
    }
}

pub(super) fn now_secs() -> u64 {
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

fn check_bili_code(data: &Value, label: &str) -> Result<(), String> {
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(0);
    if code != 0 {
        return Err(format!("{label} API error {code}"));
    }
    Ok(())
}

async fn wbi_get_json(
    client: &reqwest::Client,
    url: &str,
    params: &[(String, String)],
    auth_cookie: Option<&str>,
    label: &str,
) -> Result<Value, String> {
    for attempt in 0..2 {
        let (mixin_key, wbi_cookie) = ensure_wbi_keys(client, attempt > 0).await?;
        let cookie = merge_cookies(&wbi_cookie, auth_cookie);
        let signed = sign_wbi_params(params, &mixin_key, now_secs());
        let resp = bili_get(client, &format!("{url}?{signed}"), Some(&cookie))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if resp.status().as_u16() == 412 {
            return Err("Bilibili rate limited (HTTP 412), please try again later".into());
        }
        if !resp.status().is_success() {
            return Err(format!("{label} HTTP {}", resp.status().as_u16()));
        }
        let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
        let code = data.get("code").and_then(Value::as_i64).unwrap_or(0);
        if (code == -352 || code == -403) && attempt == 0 {
            continue;
        }
        return Ok(data);
    }
    Err(format!("{label} WBI retry exhausted"))
}

struct BiliTrackFields {
    artists: Vec<String>,
    artist_ids: Vec<String>,
    duration_ms: Option<u64>,
    description: Option<String>,
    genres: Vec<String>,
    page_count: Option<u32>,
    extra: Value,
}

fn build_bili_track(v: &Value, fields: BiliTrackFields) -> Option<StreamingTrack> {
    let bvid = str_field(v, &["bvid"])?;
    let title = decode_html_entities(&clean_title(v.get("title").and_then(Value::as_str)?));
    if title.is_empty() {
        return None;
    }
    let (year, release_date) = v
        .get("pubdate")
        .and_then(Value::as_i64)
        .map(|secs| super::millis_to_year_date(secs * 1000))
        .unwrap_or((None, None));
    Some(StreamingTrack {
        platform: StreamingPlatform::Bili,
        clean_title: title.clone(),
        title,
        aliases: Vec::new(),
        artists: fields.artists,
        artist_ids: fields.artist_ids,
        album: None,
        album_id: None,
        duration_ms: fields.duration_ms,
        cover_url: upgrade_https(v.get("pic").and_then(Value::as_str).map(String::from)),
        year,
        release_date,
        track_number: None,
        genres: fields.genres,
        description: fields.description,
        qualities: Vec::new(),
        page_count: fields.page_count,
        web_url: Some(format!("https://www.bilibili.com/video/{bvid}")),
        extra: fields.extra,
        id: bvid,
        score: None,
    })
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
    let items = list.iter().filter_map(parse_video_value).collect();
    (items, page < num_pages)
}

fn parse_video_value(v: &Value) -> Option<StreamingTrack> {
    let bvid = str_field(v, &["bvid"])?;
    let author: Vec<String> = v
        .get("author")
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .into_iter()
        .collect();
    let artist_ids = if author.is_empty() {
        Vec::new()
    } else {
        v.get("mid")
            .and_then(Value::as_u64)
            .filter(|&m| m > 0)
            .map(|m| vec![m.to_string()])
            .unwrap_or_default()
    };
    let duration_ms = v
        .get("duration")
        .and_then(Value::as_str)
        .and_then(parse_mmss_duration_ms);
    let description = v
        .get("description")
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let genres = v
        .get("tag")
        .and_then(Value::as_str)
        .map(|t| split_genre_string(t).into_iter().take(5).collect())
        .unwrap_or_default();
    let extra = json!({
        "bvid": bvid,
        "aid": v.get("aid").cloned().unwrap_or(Value::Null),
    });
    build_bili_track(
        v,
        BiliTrackFields {
            artists: author,
            artist_ids,
            duration_ms,
            description,
            genres,
            page_count: None,
            extra,
        },
    )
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
    if let Some(json) = send_json_opt(bili_get(client, SPI_URL, None)).await {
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
    let nav = bili_get(client, NAV_URL, None)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let extract_stem = |ptr: &str| -> Option<String> {
        let file = nav.pointer(ptr)?.as_str()?.rsplit('/').next()?;
        Some(file.split('.').next()?.to_string())
    };
    let img_key = extract_stem("/data/wbi_img/img_url")
        .ok_or_else(|| "Bilibili WBI img_key missing".to_string())?;
    let sub_key = extract_stem("/data/wbi_img/sub_url")
        .ok_or_else(|| "Bilibili WBI sub_url missing".to_string())?;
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
    auth_cookie: Option<&str>,
) -> Result<(Vec<StreamingTrack>, bool), String> {
    let mut params = vec![
        ("keyword".into(), query.to_string()),
        ("order".into(), "totalrank".into()),
        ("page".into(), page.max(1).to_string()),
        ("page_size".into(), limit.min(30).to_string()),
        ("search_type".into(), "video".into()),
    ];
    if music_only {
        params.push(("tids".into(), "3".into()));
    }
    let data = wbi_get_json(client, SEARCH_URL, &params, auth_cookie, "Bilibili").await?;
    check_bili_code(&data, "Bilibili")?;
    Ok(parse_search_response(&data))
}

pub async fn fetch_pages(
    client: &reqwest::Client,
    bvid: &str,
) -> Result<Vec<BilibiliPage>, String> {
    let data = send_json(
        bili_get(client, PAGELIST_URL, None).query(&[("bvid", bvid)]),
        "Bilibili pagelist",
    )
    .await?;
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

fn extract_stream_urls(node: &Value) -> Vec<String> {
    let mut urls = Vec::new();
    for key in ["baseUrl", "base_url"] {
        if let Some(u) = node
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            urls.push(u.to_string());
            break;
        }
    }
    for key in ["backupUrl", "backup_url"] {
        if let Some(arr) = node.get(key).and_then(Value::as_array) {
            for item in arr {
                if let Some(u) = item.as_str().filter(|s| !s.is_empty()) {
                    if !urls.iter().any(|existing| existing == u) {
                        urls.push(u.to_string());
                    }
                }
            }
            break;
        }
    }
    urls
}

fn pick_primary_and_backups(urls: Vec<String>) -> Option<(String, Vec<String>)> {
    if urls.is_empty() {
        return None;
    }
    let idx = urls
        .iter()
        .position(|u| !u.to_ascii_lowercase().contains("mcdn.bilivideo"))
        .unwrap_or(0);
    let mut rest = urls;
    let primary = rest.remove(idx);
    Some((primary, rest))
}

fn audio_quality_label(quality_id: u32, bandwidth: u64) -> String {
    match quality_id {
        30251 => "Hi-Res FLAC".into(),
        30250 => "Dolby Atmos".into(),
        30280 => "192 kbps".into(),
        30232 => "132 kbps".into(),
        30216 => "64 kbps".into(),
        _ if bandwidth > 0 => format!("{} kbps", bandwidth / 1000),
        _ => "Audio".into(),
    }
}

fn build_play_url(
    node: &Value,
    cid: u64,
    duration_secs: Option<u64>,
    default_id: u32,
    default_codec: &str,
    default_mime: &str,
) -> Option<BilibiliPlayUrl> {
    let (url, backup_urls) = pick_primary_and_backups(extract_stream_urls(node))?;
    let quality_id = node
        .get("id")
        .and_then(Value::as_u64)
        .map_or(default_id, |v| v as u32);
    let bandwidth = node.get("bandwidth").and_then(Value::as_u64).unwrap_or(0);
    Some(BilibiliPlayUrl {
        url,
        backup_urls,
        cid,
        quality_id,
        quality_label: audio_quality_label(quality_id, bandwidth),
        codec: str_field(node, &["codecs"]).unwrap_or_else(|| default_codec.into()),
        mime_type: str_field(node, &["mimeType", "mime_type"])
            .unwrap_or_else(|| default_mime.into()),
        bandwidth,
        duration_secs,
    })
}

pub fn parse_play_url_response(data: &Value, cid: u64) -> Result<BilibiliPlayUrl, String> {
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(0);
    if code != 0 {
        let msg = data.get("message").and_then(Value::as_str).unwrap_or("");
        return Err(format!("Bilibili playurl API error {code}: {msg}"));
    }
    let duration_secs = data
        .pointer("/data/dash/duration")
        .and_then(Value::as_u64)
        .or_else(|| {
            data.pointer("/data/timelength")
                .and_then(Value::as_u64)
                .map(|ms| ms / 1000)
        });
    if let Some(flac) = data
        .pointer("/data/dash/flac/audio")
        .filter(|v| v.is_object())
    {
        if let Some(play) = build_play_url(flac, cid, duration_secs, 30251, "flac", "audio/flac") {
            return Ok(play);
        }
    }
    if let Some(audios) = data.pointer("/data/dash/audio").and_then(Value::as_array) {
        let mut ranked: Vec<&Value> = audios.iter().collect();
        ranked.sort_by_key(|a| {
            let id = a.get("id").and_then(Value::as_u64).unwrap_or(0);
            let bw = a.get("bandwidth").and_then(Value::as_u64).unwrap_or(0);
            std::cmp::Reverse((id, bw))
        });
        for item in ranked {
            if let Some(play) = build_play_url(item, cid, duration_secs, 30280, "aac", "audio/mp4")
            {
                return Ok(play);
            }
        }
    }
    if let Some(url) = data
        .pointer("/data/durl/0/url")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        return Ok(BilibiliPlayUrl {
            url: url.to_string(),
            backup_urls: Vec::new(),
            cid,
            quality_id: 0,
            quality_label: "MP4".into(),
            codec: "aac".into(),
            mime_type: "video/mp4".into(),
            bandwidth: 0,
            duration_secs,
        });
    }
    Err("Bilibili returned no playable audio stream".into())
}

pub async fn fetch_play_url(
    client: &reqwest::Client,
    bvid: &str,
    cid: Option<u64>,
    auth_cookie: Option<&str>,
) -> Result<BilibiliPlayUrl, String> {
    let target_cid = match cid {
        Some(c) if c > 0 => c,
        _ => fetch_pages(client, bvid)
            .await?
            .into_iter()
            .next()
            .map(|p| p.cid)
            .ok_or_else(|| "Bilibili video has no pages".to_string())?,
    };
    let params = vec![
        ("bvid".into(), bvid.to_string()),
        ("cid".into(), target_cid.to_string()),
        ("fnval".into(), "4048".into()),
        ("fnver".into(), "0".into()),
        ("fourk".into(), "1".into()),
        ("qn".into(), "127".into()),
    ];
    let data = wbi_get_json(
        client,
        PLAYURL_URL,
        &params,
        auth_cookie,
        "Bilibili playurl",
    )
    .await?;
    let mut play = parse_play_url_response(&data, target_cid)?;
    pick_reachable_play_url(client, &mut play).await;
    Ok(play)
}

async fn pick_reachable_play_url(client: &reqwest::Client, play: &mut BilibiliPlayUrl) {
    if play.backup_urls.is_empty() {
        return;
    }
    let candidates = std::iter::once(play.url.clone()).chain(play.backup_urls.iter().cloned());
    let mut picked: Option<String> = None;
    for candidate in candidates {
        let probe = client
            .get(&candidate)
            .timeout(std::time::Duration::from_secs(3))
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", REFERER)
            .header("Origin", "https://www.bilibili.com")
            .header("Range", "bytes=0-0")
            .send()
            .await;
        if let Ok(resp) = probe {
            let status = resp.status().as_u16();
            if status == 200 || status == 206 {
                picked = Some(candidate);
                break;
            }
        }
    }
    if let Some(best) = picked {
        if best != play.url {
            let old = std::mem::replace(&mut play.url, best.clone());
            play.backup_urls.retain(|u| u != &best);
            play.backup_urls.push(old);
        }
    }
}

pub fn parse_related_response(data: &Value) -> Vec<StreamingTrack> {
    let Some(list) = data.get("data").and_then(Value::as_array) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|v| {
            let bvid = str_field(v, &["bvid"])?;
            let author: Vec<String> = v
                .pointer("/owner/name")
                .and_then(Value::as_str)
                .map(decode_html_entities)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .into_iter()
                .collect();
            let artist_ids = if author.is_empty() {
                Vec::new()
            } else {
                v.pointer("/owner/mid")
                    .and_then(Value::as_u64)
                    .filter(|&m| m > 0)
                    .map(|m| vec![m.to_string()])
                    .unwrap_or_default()
            };
            let duration_ms = v
                .get("duration")
                .and_then(Value::as_u64)
                .filter(|&secs| secs > 0)
                .map(|secs| secs * 1000);
            let description = v
                .get("desc")
                .and_then(Value::as_str)
                .map(decode_html_entities)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let extra = json!({
                "bvid": bvid,
                "aid": v.get("aid").cloned().unwrap_or(Value::Null),
                "cid": v.get("cid").cloned().unwrap_or(Value::Null),
            });
            build_bili_track(
                v,
                BiliTrackFields {
                    artists: author,
                    artist_ids,
                    duration_ms,
                    description,
                    genres: Vec::new(),
                    page_count: v.get("videos").and_then(Value::as_u64).map(|n| n as u32),
                    extra,
                },
            )
        })
        .collect()
}

pub async fn fetch_up_detail(
    client: &reqwest::Client,
    mid: &str,
    auth_cookie: Option<&str>,
) -> Result<Option<(StreamingArtist, Option<String>, Option<u32>)>, String> {
    let trimmed = mid.trim();
    if trimmed.is_empty() || !trimmed.chars().all(|c| c.is_ascii_digit()) {
        return Ok(None);
    }
    let Some(data) = send_json_opt(
        bili_get(
            client,
            "https://api.bilibili.com/x/web-interface/card",
            auth_cookie,
        )
        .query(&[("mid", trimmed)]),
    )
    .await
    else {
        return Ok(None);
    };
    if data.get("code").and_then(Value::as_i64).unwrap_or(-1) != 0 {
        return Ok(None);
    }
    let Some(card) = data.pointer("/data/card") else {
        return Ok(None);
    };
    let Some(name) = str_field(card, &["name"]) else {
        return Ok(None);
    };
    Ok(Some((
        StreamingArtist {
            platform: StreamingPlatform::Bili,
            id: trimmed.to_string(),
            name,
            image_url: upgrade_https(card.get("face").and_then(Value::as_str).map(String::from)),
            web_url: Some(format!("https://space.bilibili.com/{trimmed}")),
            source: None,
        },
        str_field(card, &["sign"]),
        data.pointer("/data/archive_count")
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .map(|n| n as u32),
    )))
}

pub async fn fetch_related_videos(
    client: &reqwest::Client,
    bvid: &str,
    auth_cookie: Option<&str>,
) -> Result<Vec<StreamingTrack>, String> {
    let data = send_json(
        bili_get(client, RELATED_URL, auth_cookie).query(&[("bvid", bvid)]),
        "Bilibili related",
    )
    .await?;
    check_bili_code(&data, "Bilibili related")?;
    Ok(parse_related_response(&data))
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BilibiliBgmInfo {
    pub music_id: Option<String>,
    pub title: String,
    pub author: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BilibiliLyricsContext {
    pub bvid: String,
    pub cid: u64,
    pub bgm_info: Option<BilibiliBgmInfo>,
    pub part_title: Option<String>,
    pub description: Option<String>,
    pub raw_title: String,
    pub up_author: Option<String>,
    pub duration_ms: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BilibiliSubtitleKind {
    Cc,
    Ai,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BilibiliSubtitleMeta {
    pub kind: BilibiliSubtitleKind,
    pub lan: String,
    pub lan_doc: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BilibiliSubtitleCue {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BilibiliSubtitleTrack {
    pub kind: BilibiliSubtitleKind,
    pub lan: String,
    pub lan_doc: String,
    pub cues: Vec<BilibiliSubtitleCue>,
}

fn strip_book_title_marks(input: &str) -> &str {
    let trimmed = input.trim();
    trimmed
        .strip_prefix('《')
        .and_then(|s| s.strip_suffix('》'))
        .map(str::trim)
        .unwrap_or(trimmed)
}

fn split_bgm_title_author(raw_title: &str) -> (String, Option<String>) {
    let trimmed = raw_title.trim();
    for sep in [" - ", " – ", " — ", " － "] {
        if let Some((head, tail)) = trimmed.split_once(sep) {
            let title = strip_book_title_marks(head);
            let author = tail.trim();
            if !title.is_empty() && !author.is_empty() {
                return (title.to_string(), Some(author.to_string()));
            }
        }
    }
    (strip_book_title_marks(trimmed).to_string(), None)
}

pub fn parse_bgm_info(node: &Value) -> Option<BilibiliBgmInfo> {
    if !node.is_object() {
        return None;
    }
    let raw_title = node
        .get("music_title")
        .or_else(|| node.get("title"))
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| strip_bgm_discovery_wrapper(&s))
        .filter(|s| !s.is_empty())?;
    let explicit_author = node
        .get("author")
        .or_else(|| node.get("singer"))
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let (title, split_author) = split_bgm_title_author(&raw_title);
    if title.is_empty() {
        return None;
    }
    let author = explicit_author
        .or(split_author)
        .filter(|a| !a.eq_ignore_ascii_case(&title));
    let music_id = node
        .get("music_id")
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .filter(|s| !s.trim().is_empty());
    Some(BilibiliBgmInfo {
        music_id,
        title,
        author,
    })
}

fn strip_bgm_discovery_wrapper(raw: &str) -> String {
    let mut s = raw.trim();
    if let Some(rest) = s.strip_prefix("发现") {
        s = rest.trim();
    }
    for (open, close) in [('《', '》'), ('「', '」'), ('『', '』')] {
        if let Some(inner) = s.strip_prefix(open).and_then(|r| r.strip_suffix(close)) {
            s = inner.trim();
            break;
        }
    }
    s.to_string()
}

fn normalize_subtitle_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("//") {
        Some(format!("https:{trimmed}"))
    } else if trimmed.starts_with("http://") {
        upgrade_https(Some(trimmed.to_string()))
    } else if trimmed.starts_with("https://") {
        Some(trimmed.to_string())
    } else {
        None
    }
}

pub(crate) fn subtitle_lang_priority(lan: &str) -> u8 {
    let lower = lan.to_ascii_lowercase();
    let base = lower.strip_prefix("ai-").unwrap_or(&lower);
    if base.starts_with("zh") {
        0
    } else if base.starts_with("ja") || base.starts_with("jp") {
        1
    } else if base.starts_with("en") {
        2
    } else {
        3
    }
}

fn parse_subtitle_meta_item(item: &Value) -> Option<BilibiliSubtitleMeta> {
    let url = item
        .get("subtitle_url")
        .and_then(Value::as_str)
        .and_then(normalize_subtitle_url)?;
    let lan = str_field(item, &["lan"]).unwrap_or_default();
    let lan_doc = str_field(item, &["lan_doc"]).unwrap_or_default();
    let is_ai = item.get("ai_type").and_then(Value::as_i64).unwrap_or(0) == 1
        || item.get("type").and_then(Value::as_i64).unwrap_or(0) == 1
        || lan.to_ascii_lowercase().starts_with("ai-");
    Some(BilibiliSubtitleMeta {
        kind: if is_ai {
            BilibiliSubtitleKind::Ai
        } else {
            BilibiliSubtitleKind::Cc
        },
        lan,
        lan_doc,
        url,
    })
}

pub fn parse_subtitle_list(player_data: &Value) -> Vec<BilibiliSubtitleMeta> {
    let list = player_data
        .pointer("/data/subtitle/subtitles")
        .or_else(|| player_data.pointer("/data/subtitle/list"))
        .and_then(Value::as_array);
    let Some(arr) = list else {
        return Vec::new();
    };
    let mut out: Vec<BilibiliSubtitleMeta> =
        arr.iter().filter_map(parse_subtitle_meta_item).collect();
    out.sort_by_key(|m| {
        let kind_rank = match m.kind {
            BilibiliSubtitleKind::Cc => 0u8,
            BilibiliSubtitleKind::Ai => 1u8,
        };
        (kind_rank, subtitle_lang_priority(&m.lan))
    });
    out
}

pub fn parse_subtitle_body(body: &Value) -> Vec<BilibiliSubtitleCue> {
    let Some(arr) = body.get("body").and_then(Value::as_array) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let text = str_field(item, &["content"])?;
            let from = item.get("from").and_then(Value::as_f64)?;
            let to = item.get("to").and_then(Value::as_f64).unwrap_or(from);
            let start_ms = (from * 1000.0).round() as i64;
            let end_ms = (to * 1000.0).round().max(start_ms as f64) as i64;
            Some(BilibiliSubtitleCue {
                start_ms,
                end_ms,
                text,
            })
        })
        .collect()
}

pub fn parse_lyrics_context(
    bvid: &str,
    cid: u64,
    view_data: Option<&Value>,
    player_data: Option<&Value>,
) -> BilibiliLyricsContext {
    let view = view_data.and_then(|v| v.get("data"));
    let player = player_data.and_then(|p| p.get("data"));
    let resolved_cid = if cid > 0 {
        cid
    } else {
        view.and_then(|d| d.get("cid"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
    };
    let pages = view.and_then(|d| d.get("pages")).and_then(Value::as_array);
    let selected_page = pages.and_then(|arr| {
        arr.iter()
            .find(|p| p.get("cid").and_then(Value::as_u64) == Some(resolved_cid))
            .or_else(|| (arr.len() > 1).then(|| &arr[0]))
    });
    let part_title = selected_page
        .filter(|_| pages.is_some_and(|arr| arr.len() > 1))
        .and_then(|p| p.get("part"))
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let bgm_info = player
        .and_then(|d| d.get("bgm_info"))
        .and_then(parse_bgm_info)
        .or_else(|| {
            view.and_then(|d| d.get("bgm_info"))
                .and_then(parse_bgm_info)
        });
    let decoded_field = |key: &str| {
        view.and_then(|d| d.get(key))
            .and_then(Value::as_str)
            .map(decode_html_entities)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    let up_author = view
        .and_then(|d| d.pointer("/owner/name"))
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let duration_secs = selected_page
        .and_then(|p| p.get("duration"))
        .and_then(Value::as_u64)
        .filter(|&s| s > 0)
        .or_else(|| {
            view.and_then(|d| d.get("duration"))
                .and_then(Value::as_u64)
                .filter(|&s| s > 0)
        });
    BilibiliLyricsContext {
        bvid: bvid.to_string(),
        cid: resolved_cid,
        bgm_info,
        part_title,
        description: decoded_field("desc"),
        raw_title: decoded_field("title").unwrap_or_default(),
        up_author,
        duration_ms: duration_secs.map(|s| s * 1000),
    }
}

async fn fetch_subtitles_from_player(
    client: &reqwest::Client,
    player_data: &Value,
) -> Vec<BilibiliSubtitleTrack> {
    let metas = parse_subtitle_list(player_data);
    if metas.is_empty() {
        return Vec::new();
    }
    let mut tracks = Vec::new();
    let mut got_cc = false;
    let mut got_ai = false;
    for meta in metas {
        match meta.kind {
            BilibiliSubtitleKind::Cc if got_cc => continue,
            BilibiliSubtitleKind::Ai if got_ai => continue,
            _ => {}
        }
        let Ok(body) = send_json(bili_get(client, &meta.url, None), "Bilibili subtitle").await
        else {
            continue;
        };
        let cues = parse_subtitle_body(&body);
        if cues.is_empty() {
            continue;
        }
        match meta.kind {
            BilibiliSubtitleKind::Cc => got_cc = true,
            BilibiliSubtitleKind::Ai => got_ai = true,
        }
        tracks.push(BilibiliSubtitleTrack {
            kind: meta.kind,
            lan: meta.lan,
            lan_doc: meta.lan_doc,
            cues,
        });
        if got_cc && got_ai {
            break;
        }
    }
    tracks
}

pub async fn fetch_lyrics_context_and_subtitles(
    client: &reqwest::Client,
    bvid: &str,
    cid: Option<u64>,
    auth_cookie: Option<&str>,
) -> Result<(BilibiliLyricsContext, Vec<BilibiliSubtitleTrack>), String> {
    let view = send_json(
        bili_get(client, VIEW_URL, auth_cookie).query(&[("bvid", bvid)]),
        "Bilibili view",
    )
    .await?;
    check_bili_code(&view, "Bilibili view")?;
    let resolved_cid = cid
        .filter(|&c| c > 0)
        .or_else(|| view.pointer("/data/cid").and_then(Value::as_u64))
        .unwrap_or(0);
    let player = if resolved_cid > 0 {
        let params = vec![
            ("bvid".into(), bvid.to_string()),
            ("cid".into(), resolved_cid.to_string()),
        ];
        match wbi_get_json(
            client,
            PLAYER_WBI_V2_URL,
            &params,
            auth_cookie,
            "Bilibili player/v2",
        )
        .await
        {
            Ok(data) if check_bili_code(&data, "Bilibili player/v2").is_ok() => Some(data),
            _ => None,
        }
    } else {
        None
    };
    let ctx = parse_lyrics_context(bvid, resolved_cid, Some(&view), player.as_ref());
    let subtitles = match player.as_ref() {
        Some(p) => fetch_subtitles_from_player(client, p).await,
        None => Vec::new(),
    };
    Ok((ctx, subtitles))
}

#[cfg(test)]
mod lyrics_context_tests {
    use super::*;

    #[test]
    fn parses_bgm_info_and_splits_artist() {
        let with_sep = json!({ "music_id": "12345", "music_title": "《晴天》 - 周杰伦" });
        let parsed = parse_bgm_info(&with_sep).expect("bgm info");
        assert_eq!(parsed.music_id.as_deref(), Some("12345"));
        assert_eq!(parsed.title, "晴天");
        assert_eq!(parsed.author.as_deref(), Some("周杰伦"));

        let explicit = json!({ "music_title": "晴天", "author": "周杰伦" });
        let parsed_exp = parse_bgm_info(&explicit).expect("explicit bgm");
        assert_eq!(parsed_exp.title, "晴天");
        assert_eq!(parsed_exp.author.as_deref(), Some("周杰伦"));

        assert!(parse_bgm_info(&json!({ "music_title": "  " })).is_none());
    }

    #[test]
    fn distinguishes_human_cc_and_ai_subtitles_and_handles_missing_silently() {
        let player = json!({
            "data": {
                "subtitle": {
                    "subtitles": [
                        {
                            "lan": "ai-zh",
                            "lan_doc": "中文（自动生成）",
                            "ai_type": 1,
                            "type": 1,
                            "subtitle_url": "//aisubtitle.hdslb.com/ai.json"
                        },
                        {
                            "lan": "en-US",
                            "lan_doc": "English",
                            "ai_type": 0,
                            "type": 0,
                            "subtitle_url": "//aisubtitle.hdslb.com/en.json"
                        },
                        {
                            "lan": "zh-CN",
                            "lan_doc": "中文",
                            "ai_type": 0,
                            "type": 0,
                            "subtitle_url": "//aisubtitle.hdslb.com/zh.json"
                        },
                        {
                            "lan": "ai-ja",
                            "lan_doc": "日本語（自动）",
                            "ai_type": 0,
                            "type": 0,
                            "subtitle_url": ""
                        }
                    ]
                }
            }
        });
        let metas = parse_subtitle_list(&player);
        assert_eq!(metas.len(), 3);
        assert_eq!(metas[0].kind, BilibiliSubtitleKind::Cc);
        assert_eq!(metas[0].lan, "zh-CN");
        assert_eq!(metas[0].url, "https://aisubtitle.hdslb.com/zh.json");
        assert_eq!(metas[1].kind, BilibiliSubtitleKind::Cc);
        assert_eq!(metas[1].lan, "en-US");
        assert_eq!(metas[2].kind, BilibiliSubtitleKind::Ai);
        assert_eq!(metas[2].lan, "ai-zh");

        let empty =
            json!({ "data": { "need_login_subtitle": true, "subtitle": { "subtitles": [] } } });
        assert!(parse_subtitle_list(&empty).is_empty());
    }

    #[test]
    fn parses_subtitle_body_and_lyrics_context_for_multipart() {
        let body = json!({
            "body": [
                { "from": 1.25, "to": 3.5, "content": "故事的小黄花" },
                { "from": 4.0, "to": 5.0, "content": "   " }
            ]
        });
        let cues = parse_subtitle_body(&body);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].start_ms, 1_250);
        assert_eq!(cues[0].end_ms, 3_500);
        assert_eq!(cues[0].text, "故事的小黄花");

        let view = json!({
            "data": {
                "cid": 100,
                "title": "合集标题",
                "desc": "歌名：晴天\n原唱：周杰伦",
                "duration": 600,
                "owner": { "name": "某音乐UP" },
                "pages": [
                    { "cid": 100, "page": 1, "part": "P1 稻香", "duration": 223 },
                    { "cid": 200, "page": 2, "part": "P2 晴天", "duration": 269 }
                ]
            }
        });
        let player = json!({
            "data": {
                "bgm_info": { "music_id": "99", "music_title": "晴天 - 周杰伦" }
            }
        });
        let ctx = parse_lyrics_context("BV1xx", 200, Some(&view), Some(&player));
        assert_eq!(ctx.cid, 200);
        assert_eq!(ctx.part_title.as_deref(), Some("P2 晴天"));
        assert_eq!(ctx.duration_ms, Some(269_000));
        assert_eq!(ctx.up_author.as_deref(), Some("某音乐UP"));
        assert_eq!(ctx.bgm_info.as_ref().unwrap().title, "晴天");
    }

    #[tokio::test]
    async fn picks_reachable_backup_url_when_primary_returns_403() {
        use axum::http::StatusCode;
        use axum::routing::get;
        use axum::Router;

        let app = Router::new()
            .route("/primary.m4s", get(|| async { StatusCode::FORBIDDEN }))
            .route(
                "/backup.m4s",
                get(|| async { (StatusCode::PARTIAL_CONTENT, "a") }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let mut play = BilibiliPlayUrl {
            url: format!("http://{addr}/primary.m4s"),
            backup_urls: vec![format!("http://{addr}/backup.m4s")],
            cid: 1,
            quality_id: 30280,
            quality_label: "AAC".into(),
            codec: "aac".into(),
            mime_type: "audio/mp4".into(),
            bandwidth: 128_000,
            duration_secs: Some(120),
        };
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        pick_reachable_play_url(&client, &mut play).await;
        assert_eq!(play.url, format!("http://{addr}/backup.m4s"));
        assert_eq!(play.backup_urls, vec![format!("http://{addr}/primary.m4s")]);
    }
}

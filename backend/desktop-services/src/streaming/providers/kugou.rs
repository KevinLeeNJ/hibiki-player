use super::{extract_year, pick_best_match, ENRICH_TIMEOUT, SEARCH_TIMEOUT};
use crate::streaming::clean::{clean_title, upgrade_https};
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingPlatform, StreamingQuality, StreamingTrack,
};
use crate::streaming::song_match::{
    first_artist_hint, is_unknown_album, pick_best_song_candidate, strip_song_title_noise,
};
use md5::{Digest, Md5};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SEARCH_URL: &str = "https://complexsearch.kugou.com/v2/search/song";
const SIGNATURE_SALT: &str = "LnT6xpN3khm36zse0QzvmgTZ3waWdRSA";

fn md5_hex(input: &str) -> String {
    hex::encode(Md5::digest(input.as_bytes()))
}

fn normalize_kugou_img(raw: Option<&str>) -> Option<String> {
    upgrade_https(raw.map(|u| u.replace("{size}", "400")))
}

pub fn parse_search_response(data: &Value) -> (Vec<StreamingTrack>, bool) {
    let Some(lists) = data.pointer("/data/lists").and_then(Value::as_array) else {
        return (Vec::new(), false);
    };
    let mut items = Vec::new();
    for entry in lists {
        if let Some(track) = parse_song_value(entry) {
            items.push(track);
        }
        if let Some(grp) = entry.get("Grp").and_then(Value::as_array) {
            for child in grp.iter().take(2) {
                if let Some(track) = parse_song_value(child) {
                    items.push(track);
                }
            }
        }
    }
    let total = data
        .pointer("/data/total")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    (items, total as usize > lists.len())
}

fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let hash = v
        .get("FileHash")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())?
        .to_string();
    let title = v
        .get("SongName")
        .and_then(Value::as_str)
        .map(clean_title)
        .filter(|s| !s.is_empty())?;
    let artists: Vec<String> = v
        .get("Singers")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|s| s.get("name").and_then(Value::as_str).map(String::from))
                .collect()
        })
        .filter(|list: &Vec<String>| !list.is_empty())
        .unwrap_or_else(|| {
            v.get("SingerName")
                .and_then(Value::as_str)
                .map(|s| s.split('、').map(|p| p.trim().to_string()).collect())
                .unwrap_or_default()
        });
    let album = v
        .get("AlbumName")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(String::from);
    let album_id = v
        .get("AlbumID")
        .and_then(|x| {
            x.as_str()
                .map(String::from)
                .or_else(|| x.as_i64().map(|n| n.to_string()))
        })
        .filter(|s| !s.is_empty() && s != "0");
    let duration_ms = v.get("Duration").and_then(Value::as_u64).map(|s| s * 1000);
    let cover_url = normalize_kugou_img(v.get("Image").and_then(Value::as_str));
    let mut qualities = Vec::new();
    if v.get("ResFileHash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "Hi-Res".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("SQFileHash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "FLAC".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("HQFileHash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "320K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(320),
        });
    }
    let year = v
        .get("PublishTime")
        .and_then(Value::as_str)
        .and_then(extract_year);
    let mut aliases = Vec::new();
    for key in ["OriSongName", "Suffix"] {
        if let Some(raw) = v.get(key).and_then(Value::as_str) {
            let trimmed = raw
                .trim()
                .trim_matches(|c| c == '(' || c == ')' || c == '（' || c == '）')
                .trim();
            if !trimmed.is_empty()
                && !trimmed.eq_ignore_ascii_case(&title)
                && !aliases
                    .iter()
                    .any(|a: &String| a.eq_ignore_ascii_case(trimmed))
            {
                aliases.push(trimmed.to_string());
            }
        }
    }
    Some(StreamingTrack {
        platform: StreamingPlatform::Kg,
        clean_title: title.clone(),
        title,
        aliases,
        artists,
        artist_ids: Vec::new(),
        album,
        album_id,
        duration_ms,
        cover_url,
        year,
        track_number: None,
        qualities,
        page_count: None,
        web_url: Some(format!("https://www.kugou.com/song/#hash={hash}")),
        extra: json!({
            "hash": hash,
            "hashes": {
                "128k": hash, "320k": v.get("HQFileHash"),
                "flac": v.get("SQFileHash"), "flac24bit": v.get("ResFileHash"),
            },
            "albumAudioId": v.get("MixSongID").cloned().unwrap_or(Value::Null),
        }),
        id: hash,
        score: None,
    })
}

async fn kugou_song_search(
    client: &reqwest::Client,
    keyword: &str,
    page: u32,
    limit: u32,
    timeout: Duration,
) -> Result<Value, String> {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64);
    let mid = md5_hex(&ms.to_string());
    let mut params: BTreeMap<String, String> = BTreeMap::from([
        ("appid".into(), "3116".into()),
        ("clienttime".into(), (ms / 1000).to_string()),
        ("clientver".into(), "11070".into()),
        ("dfid".into(), "-".into()),
        ("iscorrection".into(), "1".into()),
        ("keyword".into(), keyword.to_string()),
        ("mid".into(), mid.clone()),
        ("page".into(), page.max(1).to_string()),
        ("pagesize".into(), limit.to_string()),
        ("platform".into(), "AndroidFilter".into()),
        ("sorttype".into(), "0".into()),
        ("token".into(), String::new()),
        ("userid".into(), "0".into()),
        ("uuid".into(), "-".into()),
    ]);
    let payload: String = params.iter().map(|(k, v)| format!("{k}={v}")).collect();
    let sig = md5_hex(&format!("{SIGNATURE_SALT}{payload}{SIGNATURE_SALT}"));
    params.insert("signature".into(), sig);
    let resp = client
        .get(SEARCH_URL)
        .timeout(timeout)
        .query(&params)
        .header("KG-CLIENTTIMEMS", ms.to_string())
        .header("KG-RC", "1")
        .header("KG-Rec", "1")
        .header("mid", &mid)
        .header("x-router", "complexsearch.kugou.com")
        .header("User-Agent", "Android14-1070-11070-201-0-SearchSong-wifi")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Kugou HTTP {}", resp.status().as_u16()));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn search_songs(
    client: &reqwest::Client,
    query: &str,
    page: u32,
    limit: u32,
) -> Result<(Vec<StreamingTrack>, bool), String> {
    let data = kugou_song_search(client, query, page, limit, SEARCH_TIMEOUT).await?;
    Ok(parse_search_response(&data))
}

pub async fn enrich_song(
    client: &reqwest::Client,
    hint: &SongAnchorHint,
) -> Option<EnrichedMetadata> {
    let clean = strip_song_title_noise(&hint.title);
    if clean.is_empty() {
        return None;
    }
    let mut picked = None;
    if let Some(a) = first_artist_hint(hint.artist.as_deref()) {
        let keyword = format!("{clean} {a}");
        if let Ok(data) = kugou_song_search(client, &keyword, 1, 8, ENRICH_TIMEOUT).await {
            let (items, _) = parse_search_response(&data);
            picked = pick_best_song_candidate(hint, &items).cloned();
        }
    }
    if picked.is_none() {
        let data = kugou_song_search(client, &clean, 1, 10, ENRICH_TIMEOUT)
            .await
            .ok()?;
        let (items, _) = parse_search_response(&data);
        picked = pick_best_song_candidate(hint, &items).cloned();
    }
    let track = picked?;
    let mut meta = EnrichedMetadata {
        image_url: track.cover_url,
        year: track.year,
        artists: track.artists,
        album_name: track.album,
        ..Default::default()
    };
    meta.platform_ids.insert("kg".into(), track.id);
    Some(meta)
}

pub async fn enrich_album(
    client: &reqwest::Client,
    album_name: &str,
    artist_name: Option<&str>,
) -> Option<EnrichedMetadata> {
    if is_unknown_album(album_name) {
        return None;
    }
    let keyword = match artist_name.filter(|s| !s.trim().is_empty()) {
        Some(a) => format!("{a} {album_name}"),
        None => album_name.to_string(),
    };
    let data = kugou_song_search(client, &keyword, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let (items, _) = parse_search_response(&data);
    let track = pick_best_match(&items, album_name, |t| t.album.as_deref())?;
    let mut meta = EnrichedMetadata {
        image_url: track.cover_url.clone(),
        year: track.year,
        ..Default::default()
    };
    if let Some(aid) = &track.album_id {
        meta.platform_ids.insert("kg".into(), aid.clone());
    }
    Some(meta)
}

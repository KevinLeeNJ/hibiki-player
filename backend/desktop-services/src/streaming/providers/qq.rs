use super::{
    extract_year, is_placeholder_image_url, pick_best_match, pick_best_match_ranked,
    ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, upgrade_https};
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingPlatform, StreamingQuality, StreamingTrack,
};
use crate::streaming::song_match::{
    first_artist_hint, is_unknown_album, pick_artist_id_from_tracks, pick_best_song_candidate,
    strip_song_title_noise,
};
use serde_json::{json, Value};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const API_URL: &str = "https://u.y.qq.com/cgi-bin/musicu.fcg";

fn album_cover(album_mid: &str) -> Option<String> {
    (!album_mid.is_empty())
        .then(|| format!("https://y.gtimg.cn/music/photo_new/T002R500x500M000{album_mid}.jpg"))
}

fn singer_cover(singer_mid: &str) -> Option<String> {
    (!singer_mid.is_empty())
        .then(|| format!("https://y.gtimg.cn/music/photo_new/T001R500x500M000{singer_mid}.jpg"))
}

pub fn parse_search_response(data: &Value) -> (Vec<StreamingTrack>, bool) {
    let Some(songs) = data.pointer("/body/item_song").and_then(Value::as_array) else {
        return (Vec::new(), false);
    };
    let items: Vec<StreamingTrack> = songs.iter().filter_map(parse_song_value).collect();
    let total = data
        .pointer("/meta/sum")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    (items, total as usize > songs.len())
}

fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let song_mid = v
        .get("mid")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let numeric_id = v.get("id").and_then(Value::as_i64).map(|i| i.to_string());
    let id = song_mid.clone().or(numeric_id)?;
    let title = v.get("name").and_then(Value::as_str)?.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v.get("singer").and_then(Value::as_array) {
        for s in arr {
            let Some(name) = s.get("name").and_then(Value::as_str) else {
                continue;
            };
            artists.push(name.to_string());
            let mid = s
                .get("mid")
                .and_then(Value::as_str)
                .filter(|x| !x.is_empty())
                .map(String::from)
                .or_else(|| {
                    s.get("id")
                        .and_then(Value::as_i64)
                        .filter(|&n| n > 0)
                        .map(|n| n.to_string())
                })
                .unwrap_or_default();
            artist_ids.push(mid);
        }
    }
    let album_obj = v.get("album");
    let album = album_obj
        .and_then(|a| a.get("name"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let album_mid = album_obj
        .and_then(|a| a.get("mid"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let cover_url = album_cover(album_mid);
    let duration_ms = v
        .get("interval")
        .and_then(Value::as_u64)
        .map(|secs| secs * 1000);
    let year = v
        .get("time_public")
        .and_then(Value::as_str)
        .and_then(extract_year);
    let track_number = v
        .get("index_album")
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let mut qualities = Vec::new();
    if v.pointer("/file/size_hires")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        > 0
    {
        qualities.push(StreamingQuality {
            label: "Hi-Res".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.pointer("/file/size_flac")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        > 0
    {
        qualities.push(StreamingQuality {
            label: "FLAC".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.pointer("/file/size_320mp3")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        > 0
    {
        qualities.push(StreamingQuality {
            label: "320K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(320),
        });
    }
    let mut aliases = Vec::new();
    for key in ["subtitle", "title"] {
        if let Some(s) = v.get(key).and_then(Value::as_str).map(str::trim) {
            if !s.is_empty()
                && !s.eq_ignore_ascii_case(&title)
                && !aliases.iter().any(|a: &String| a.eq_ignore_ascii_case(s))
            {
                aliases.push(s.to_string());
            }
        }
    }
    Some(StreamingTrack {
        platform: StreamingPlatform::Tx,
        clean_title: clean_title(&title),
        title,
        aliases,
        artists,
        artist_ids,
        album,
        album_id: (!album_mid.is_empty()).then(|| album_mid.to_string()),
        duration_ms,
        cover_url,
        year,
        track_number,
        qualities,
        page_count: None,
        web_url: song_mid
            .as_deref()
            .map(|mid| format!("https://y.qq.com/n/ryqq/songDetail/{mid}")),
        extra: json!({
            "mid": song_mid, "albumMid": album_mid,
            "songId": v.get("id"), "mediaMid": v.pointer("/file/media_mid"),
        }),
        id,
        score: None,
    })
}

async fn qq_request(
    client: &reqwest::Client,
    method: &str,
    module: &str,
    param: Value,
    timeout: Duration,
) -> Result<Value, String> {
    let body = json!({
        "comm": {
            "ct": 11,
            "cv": "1003006",
            "tmeAppID": "qqmusiclight",
            "udid": "0",
            "uid": "0",
            "v": "1003006"
        },
        "request": { "method": method, "module": module, "param": param }
    });
    let resp = client
        .post(API_URL)
        .timeout(timeout)
        .header("Cookie", "tmeLoginType=-1;")
        .header("User-Agent", "okhttp/3.14.9")
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("QQ Music HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    if data.get("code").and_then(Value::as_i64) != Some(0)
        || data.pointer("/request/code").and_then(Value::as_i64) != Some(0)
    {
        return Err("QQ Music API error".into());
    }
    data.pointer("/request/data")
        .cloned()
        .ok_or_else(|| "QQ Music empty response".into())
}

async fn qq_search(
    client: &reqwest::Client,
    query: &str,
    search_type: u32,
    page: u32,
    limit: u32,
    timeout: Duration,
) -> Result<Value, String> {
    let search_id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis())
        .to_string();
    qq_request(
        client,
        "DoSearchForQQMusicLite",
        "music.search.SearchCgiService",
        json!({
            "grp": 1,
            "highlight": 0,
            "nqc_flag": 0,
            "num_per_page": limit,
            "page_id": 1,
            "page_num": page.max(1),
            "query": query.chars().take(60).collect::<String>(),
            "remoteplace": "search.android.keyboard",
            "search_id": search_id,
            "search_type": search_type,
        }),
        timeout,
    )
    .await
}

pub async fn search_songs(
    client: &reqwest::Client,
    query: &str,
    page: u32,
    limit: u32,
) -> Result<(Vec<StreamingTrack>, bool), String> {
    let data = qq_search(client, query, 7, page, limit, SEARCH_TIMEOUT).await?;
    Ok(parse_search_response(&data))
}

pub fn parse_artist_enrich_response(data: &Value, name: &str) -> Option<EnrichedMetadata> {
    let singers = data
        .pointer("/body/singer")
        .and_then(Value::as_array)
        .or_else(|| data.pointer("/body/item_singer").and_then(Value::as_array))
        .or_else(|| data.pointer("/body/singer/list").and_then(Value::as_array))?;
    let eligible: Vec<&Value> = singers
        .iter()
        .filter(|s| {
            let album_num = s
                .get("albumNum")
                .or_else(|| s.get("album_num"))
                .and_then(Value::as_u64);
            let song_num = s
                .get("songNum")
                .or_else(|| s.get("song_num"))
                .and_then(Value::as_u64);
            !matches!((album_num, song_num), (Some(0), Some(0)))
        })
        .collect();
    let singer = pick_best_match_ranked(
        &eligible,
        name,
        |s| {
            s.get("singerName")
                .or_else(|| s.get("singer_name"))
                .and_then(Value::as_str)
                .into_iter()
                .collect()
        },
        |s| {
            let has_pic = s
                .get("singerPic")
                .or_else(|| s.get("singer_pic"))
                .and_then(Value::as_str)
                .is_some_and(|u| !is_placeholder_image_url(u));
            let catalog = s
                .get("albumNum")
                .or_else(|| s.get("album_num"))
                .and_then(Value::as_u64)
                .unwrap_or(0)
                + s.get("songNum")
                    .or_else(|| s.get("song_num"))
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
            (has_pic, catalog)
        },
    )
    .copied()?;
    let mid = singer
        .get("singerMID")
        .or_else(|| singer.get("singer_mid"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let direct_pic = singer
        .get("singerPic")
        .or_else(|| singer.get("singer_pic"))
        .and_then(Value::as_str)
        .filter(|u| !is_placeholder_image_url(u))
        .map(|u| u.replace("T001R150x150", "T001R500x500"));
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(direct_pic).or_else(|| singer_cover(mid)),
        ..Default::default()
    };
    if !mid.is_empty() {
        meta.platform_ids.insert("tx".into(), mid.to_string());
    }
    Some(meta)
}

pub async fn search_and_match_song(
    client: &reqwest::Client,
    hint: &SongAnchorHint,
) -> Option<StreamingTrack> {
    let clean = strip_song_title_noise(&hint.title);
    if clean.is_empty() {
        return None;
    }
    if let Some(artist) = first_artist_hint(hint.artist.as_deref()) {
        let keyword = format!("{clean} {artist}");
        if let Ok(data) = qq_search(client, &keyword, 7, 1, 8, ENRICH_TIMEOUT).await {
            let (items, _) = parse_search_response(&data);
            if let Some(track) = pick_best_song_candidate(hint, &items) {
                return Some(track.clone());
            }
        }
    }
    let data = qq_search(client, &clean, 7, 1, 10, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let (items, _) = parse_search_response(&data);
    pick_best_song_candidate(hint, &items).cloned()
}

pub fn enrich_artist_by_mid(mid: &str) -> Option<EnrichedMetadata> {
    let trimmed = mid.trim();
    if trimmed.is_empty() || trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mut meta = EnrichedMetadata {
        image_url: singer_cover(trimmed),
        ..Default::default()
    };
    meta.platform_ids.insert("tx".into(), trimmed.to_string());
    Some(meta)
}

pub async fn fetch_album_by_mid(
    client: &reqwest::Client,
    mid: &str,
    track_fallback: Option<&StreamingTrack>,
) -> Option<EnrichedMetadata> {
    if mid.trim().is_empty() {
        return None;
    }
    let mut meta = EnrichedMetadata {
        image_url: album_cover(mid),
        year: track_fallback.and_then(|t| t.year),
        album_name: track_fallback.and_then(|t| t.album.clone()),
        ..Default::default()
    };
    meta.platform_ids.insert("tx".into(), mid.to_string());
    if let Ok(detail) = qq_request(
        client,
        "GetAlbumDetail",
        "music.musichallAlbum.AlbumInfoServer",
        json!({ "albumMid": mid }),
        ENRICH_TIMEOUT,
    )
    .await
    {
        if let Some(desc) = detail
            .pointer("/basicInfo/desc")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            meta.description = Some(desc.to_string());
        }
        if meta.record_label.is_none() {
            meta.record_label = detail
                .pointer("/company/name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from);
        }
        if meta.album_name.is_none() {
            meta.album_name = detail
                .pointer("/basicInfo/albumName")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from);
        }
        if meta.release_date.is_none() {
            let pub_time = detail
                .pointer("/basicInfo/publishDate")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| s.len() >= 4)
                .map(String::from);
            if meta.year.is_none() {
                meta.year = pub_time.as_deref().and_then(extract_year);
            }
            meta.release_date = pub_time;
        }
    }
    Some(meta)
}

pub async fn enrich_artist(
    client: &reqwest::Client,
    name: &str,
    sample_songs: &[SongAnchorHint],
) -> Option<EnrichedMetadata> {
    let mut matched = Vec::new();
    for hint in sample_songs.iter().take(2) {
        if let Some(track) = search_and_match_song(client, hint).await {
            matched.push(track);
        }
    }
    if let Some(mid) = pick_artist_id_from_tracks(name, &matched) {
        if let Some(meta) = enrich_artist_by_mid(&mid) {
            return Some(meta);
        }
    }
    let data = qq_search(client, name, 1, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    parse_artist_enrich_response(&data, name)
}

pub async fn enrich_album(
    client: &reqwest::Client,
    album_name: &str,
    artist_name: Option<&str>,
    sample_songs: &[SongAnchorHint],
    needs_details: bool,
) -> Option<EnrichedMetadata> {
    for hint in sample_songs.iter().take(2) {
        if let Some(track) = search_and_match_song(client, hint).await {
            if let Some(ref mid) = track.album_id {
                if !needs_details {
                    let mut meta = EnrichedMetadata {
                        image_url: album_cover(mid),
                        year: track.year,
                        album_name: track.album,
                        ..Default::default()
                    };
                    meta.platform_ids.insert("tx".into(), mid.clone());
                    return Some(meta);
                }
                return fetch_album_by_mid(client, mid, Some(&track)).await;
            }
        }
    }
    if is_unknown_album(album_name) {
        return None;
    }
    let album = search_album_candidate(client, album_name, artist_name).await?;
    let mid = album
        .get("albumMID")
        .or_else(|| album.get("album_mid"))
        .or_else(|| album.get("albummid"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let pub_time = album
        .get("publicTime")
        .or_else(|| album.get("public_time"))
        .or_else(|| album.get("publish_date"))
        .and_then(Value::as_str)
        .map(String::from);
    let mut meta = if !mid.is_empty() && !needs_details {
        let mut m = EnrichedMetadata {
            image_url: album_cover(mid),
            ..Default::default()
        };
        m.platform_ids.insert("tx".into(), mid.to_string());
        m
    } else if !mid.is_empty() {
        fetch_album_by_mid(client, mid, None)
            .await
            .unwrap_or_default()
    } else {
        EnrichedMetadata::default()
    };
    if meta.year.is_none() {
        meta.year = pub_time.as_deref().and_then(extract_year);
    }
    if meta.release_date.is_none() {
        meta.release_date = pub_time.filter(|s| s.len() >= 4);
    }
    if meta.track_count.is_none() {
        meta.track_count = album
            .get("song_count")
            .or_else(|| album.get("song_num"))
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .map(|n| n as u32);
    }
    Some(meta)
}

async fn search_album_candidate(
    client: &reqwest::Client,
    album_name: &str,
    artist_name: Option<&str>,
) -> Option<Value> {
    if let Some(a) = first_artist_hint(artist_name) {
        let keyword = format!("{a} {album_name}");
        if let Ok(data) = qq_search(client, &keyword, 2, 1, 3, ENRICH_TIMEOUT).await {
            if let Some(albums) = data
                .pointer("/body/item_album")
                .or_else(|| data.pointer("/body/album/list"))
                .and_then(Value::as_array)
            {
                if let Some(hit) = pick_best_match(albums, album_name, |x| {
                    x.get("albumName")
                        .or_else(|| x.get("album_name"))
                        .or_else(|| x.get("name"))
                        .and_then(Value::as_str)
                }) {
                    return Some(hit.clone());
                }
            }
        }
    }
    let data = qq_search(client, album_name, 2, 1, 3, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let albums = data
        .pointer("/body/item_album")
        .or_else(|| data.pointer("/body/album/list"))?
        .as_array()?;
    pick_best_match(albums, album_name, |x| {
        x.get("albumName")
            .or_else(|| x.get("album_name"))
            .or_else(|| x.get("name"))
            .and_then(Value::as_str)
    })
    .cloned()
}

pub async fn enrich_song(
    client: &reqwest::Client,
    hint: &SongAnchorHint,
) -> Option<EnrichedMetadata> {
    let track = search_and_match_song(client, hint).await?;
    let mut meta = EnrichedMetadata {
        image_url: track.cover_url,
        year: track.year,
        track_number: track.track_number,
        artists: track.artists,
        album_name: track.album,
        ..Default::default()
    };
    meta.platform_ids.insert("tx".into(), track.id);
    Some(meta)
}

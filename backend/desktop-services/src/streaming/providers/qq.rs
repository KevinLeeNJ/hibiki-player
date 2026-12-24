use super::{
    extract_year, is_placeholder_image_url, pick_best_match, pick_best_match_ranked,
    ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, normalize_match_text, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingArtist, StreamingPlatform,
    StreamingQuality, StreamingTrack,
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

fn parse_qq_genres(val: Option<&Value>) -> Vec<String> {
    let Some(v) = val else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut push_raw = |raw: &str| {
        for part in split_genre_string(raw) {
            if !part.is_empty() && !out.iter().any(|x: &String| x.eq_ignore_ascii_case(&part)) {
                out.push(part);
            }
        }
    };
    match v {
        Value::String(s) => push_raw(s),
        Value::Object(map) => {
            if let Some(s) = map
                .get("name")
                .or_else(|| map.get("title"))
                .and_then(Value::as_str)
            {
                push_raw(s);
            }
        }
        Value::Array(arr) => {
            for item in arr {
                match item {
                    Value::String(s) => push_raw(s),
                    Value::Object(map) => {
                        if let Some(s) = map
                            .get("name")
                            .or_else(|| map.get("title"))
                            .and_then(Value::as_str)
                        {
                            push_raw(s);
                        }
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
    out
}

pub fn parse_song_value(raw: &Value) -> Option<StreamingTrack> {
    let v = raw.get("songInfo").unwrap_or(raw);
    let song_mid = v
        .get("mid")
        .or_else(|| v.get("songmid"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let numeric_id = v
        .get("id")
        .or_else(|| v.get("songid"))
        .and_then(Value::as_i64)
        .filter(|&i| i > 0)
        .map(|i| i.to_string());
    let id = song_mid.clone().or(numeric_id)?;
    let title = v
        .get("name")
        .or_else(|| v.get("songname"))
        .and_then(Value::as_str)?
        .trim()
        .to_string();
    if title.is_empty() {
        return None;
    }
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v.get("singer").and_then(Value::as_array) {
        for s in arr {
            let Some(name) = s.get("name").and_then(Value::as_str).map(str::trim) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            artists.push(name.to_string());
            let mid = s
                .get("mid")
                .and_then(Value::as_str)
                .map(str::trim)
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
        .or_else(|| v.get("albumname"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let album_mid = album_obj
        .and_then(|a| a.get("mid"))
        .or_else(|| v.get("albummid"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    let cover_url = album_cover(album_mid);
    let duration_ms = v
        .get("interval")
        .and_then(Value::as_u64)
        .filter(|&secs| secs > 0)
        .map(|secs| secs * 1000);
    let release_date = v
        .get("time_public")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    let track_number = v
        .get("index_album")
        .or_else(|| v.get("belongCD"))
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let genres = parse_qq_genres(v.get("genre"));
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
        .or_else(|| v.get("sizeflac"))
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
        .or_else(|| v.get("size320"))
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
        release_date,
        track_number,
        genres,
        description: None,
        qualities,
        page_count: None,
        web_url: song_mid
            .as_deref()
            .map(|mid| format!("https://y.qq.com/n/ryqq/songDetail/{mid}")),
        extra: json!({
            "mid": song_mid, "albumMid": album_mid,
            "songId": v.get("id").or_else(|| v.get("songid")),
            "mediaMid": v.pointer("/file/media_mid").or_else(|| v.get("strMediaMid")),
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

fn extract_qq_album_artists(detail: &Value) -> (Vec<String>, Vec<String>) {
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    let list = detail
        .pointer("/singer/singerList")
        .or_else(|| detail.pointer("/basicInfo/singer"))
        .or_else(|| detail.get("singer"))
        .and_then(Value::as_array);
    if let Some(arr) = list {
        for s in arr {
            if let Some(name) = s
                .get("name")
                .or_else(|| s.get("singerName"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|x| !x.is_empty())
            {
                artists.push(name.to_string());
                let mid = s
                    .get("mid")
                    .or_else(|| s.get("singerMid"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .unwrap_or_default()
                    .to_string();
                artist_ids.push(mid);
            }
        }
    }
    if artists.is_empty() {
        if let Some(name) = detail
            .pointer("/basicInfo/singerName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            artists.push(name.to_string());
            artist_ids.push(
                detail
                    .pointer("/basicInfo/singerMid")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            );
        }
    }
    (artists, artist_ids)
}

async fn fetch_qq_album_songs(
    client: &reqwest::Client,
    mid: &str,
) -> Result<Vec<StreamingTrack>, String> {
    let data = qq_request(
        client,
        "GetAlbumSongList",
        "music.musichallAlbum.AlbumSongList",
        json!({ "albumMid": mid, "begin": 0, "num": 80, "order": 2 }),
        ENRICH_TIMEOUT,
    )
    .await?;
    let songs = data
        .get("songList")
        .or_else(|| data.get("songlist"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    Ok(songs.iter().filter_map(parse_song_value).collect())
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
        release_date: track_fallback.and_then(|t| t.release_date.clone()),
        album_name: track_fallback.and_then(|t| t.album.clone()),
        artists: track_fallback
            .map(|t| t.artists.clone())
            .unwrap_or_default(),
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
        let (artists, _) = extract_qq_album_artists(&detail);
        if !artists.is_empty() {
            meta.artists = artists;
        }
        if meta.track_count.is_none() {
            meta.track_count = detail
                .pointer("/basicInfo/totalNum")
                .or_else(|| detail.pointer("/basicInfo/songNum"))
                .and_then(Value::as_u64)
                .filter(|&n| n > 0)
                .map(|n| n as u32);
        }
        let genres = parse_qq_genres(detail.pointer("/basicInfo/genre"));
        if !genres.is_empty() {
            meta.genres = genres;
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
    if let Ok(songs) = fetch_qq_album_songs(client, mid).await {
        if meta.track_count.is_none() && !songs.is_empty() {
            meta.track_count = Some(songs.len() as u32);
        }
        for (idx, song) in songs.iter().enumerate() {
            let key = normalize_match_text(&song.title);
            let num = song.track_number.unwrap_or((idx + 1) as u32);
            if !key.is_empty() {
                meta.track_numbers.entry(key).or_insert(num);
            }
        }
    }
    Some(meta)
}

async fn fetch_singer_detail_raw(
    client: &reqwest::Client,
    mid: &str,
    limit: usize,
) -> Result<Value, String> {
    qq_request(
        client,
        "get_singer_detail_info",
        "music.web_singer_info_svr",
        json!({
            "singermid": mid,
            "order": "listen",
            "begin": 0,
            "num": limit.clamp(1, 30),
        }),
        ENRICH_TIMEOUT,
    )
    .await
}

pub async fn enrich_artist_detail_by_mid(
    client: &reqwest::Client,
    mid: &str,
) -> Option<EnrichedMetadata> {
    let mut meta = enrich_artist_by_mid(mid)?;
    if let Ok(detail) = fetch_singer_detail_raw(client, mid, 5).await {
        if let Some(desc) = detail
            .get("singer_brief")
            .or_else(|| detail.get("desc"))
            .or_else(|| detail.pointer("/basic_info/desc"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            meta.description = Some(desc.to_string());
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
        if let Some(meta) = enrich_artist_detail_by_mid(client, &mid).await {
            return Some(meta);
        }
    }
    let data = qq_search(client, name, 1, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let mut meta = parse_artist_enrich_response(&data, name)?;
    if let Some(mid) = meta.platform_ids.get("tx").cloned() {
        if let Some(detail) = enrich_artist_detail_by_mid(client, &mid).await {
            if meta.description.is_none() {
                meta.description = detail.description;
            }
            if meta.image_url.is_none() {
                meta.image_url = detail.image_url;
            }
        }
    }
    Some(meta)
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
    let album_meta = match track.album_id.as_deref() {
        Some(mid) => fetch_album_by_mid(client, mid, Some(&track)).await,
        None => None,
    };
    let mut meta = EnrichedMetadata {
        image_url: track.cover_url,
        year: track.year,
        release_date: track
            .release_date
            .or_else(|| album_meta.as_ref().and_then(|a| a.release_date.clone())),
        track_number: track.track_number,
        artists: track.artists,
        album_name: track.album,
        description: album_meta.as_ref().and_then(|a| a.description.clone()),
        genres: album_meta.map(|a| a.genres).unwrap_or_default(),
        ..Default::default()
    };
    meta.platform_ids.insert("tx".into(), track.id);
    Some(meta)
}

pub struct QqArtistPayload {
    pub artist: StreamingArtist,
    pub description: Option<String>,
    pub album_count: Option<u32>,
    pub song_count: Option<u32>,
    pub hot_songs: Vec<StreamingTrack>,
}

fn parse_qq_album_item(v: &Value) -> Option<StreamingAlbum> {
    let mid = v
        .get("albumMid")
        .or_else(|| v.get("albumMID"))
        .or_else(|| v.get("album_mid"))
        .or_else(|| v.get("albummid"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let name = v
        .get("albumName")
        .or_else(|| v.get("album_name"))
        .or_else(|| v.get("name"))
        .and_then(Value::as_str)?
        .trim()
        .to_string();
    if name.is_empty() {
        return None;
    }
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v
        .get("singerList")
        .or_else(|| v.get("singers"))
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
    {
        for s in arr {
            if let Some(sn) = s
                .get("singerName")
                .or_else(|| s.get("name"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|x| !x.is_empty())
            {
                artists.push(sn.to_string());
                artist_ids.push(
                    s.get("singerMid")
                        .or_else(|| s.get("mid"))
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                );
            }
        }
    } else if let Some(sn) = v
        .get("singerName")
        .or_else(|| v.get("singer_name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        artists.push(sn.to_string());
        if let Some(sm) = v
            .get("singerMid")
            .or_else(|| v.get("singer_mid"))
            .and_then(Value::as_str)
        {
            artist_ids.push(sm.to_string());
        }
    }
    let release_date = v
        .get("publishDate")
        .or_else(|| v.get("publicTime"))
        .or_else(|| v.get("public_time"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    let song_count = v
        .get("totalNum")
        .or_else(|| v.get("song_count"))
        .or_else(|| v.get("song_num"))
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let release_type = v
        .get("albumType")
        .and_then(Value::as_str)
        .map(|t| match t.trim() {
            "Single" | "单曲" => "single".into(),
            "EP" => "ep".into(),
            "Live" | "现场" => "live".into(),
            "合集" | "Compilation" => "compilation".into(),
            _ => "album".into(),
        });
    Some(StreamingAlbum {
        platform: StreamingPlatform::Tx,
        web_url: Some(format!("https://y.qq.com/n/ryqq/albumDetail/{mid}")),
        cover_url: album_cover(&mid),
        id: mid,
        name,
        artists,
        artist_ids,
        year,
        release_date,
        song_count,
        duration_ms: None,
        release_type,
        record_label: None,
        description: None,
        genres: Vec::new(),
    })
}

pub async fn fetch_artist_detail(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    artist_name: &str,
    limit: usize,
) -> Result<Option<QqArtistPayload>, String> {
    let mid = match artist_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.bytes().all(|b| b.is_ascii_digit()))
    {
        Some(m) => Some(m.to_string()),
        None => find_singer_mid(client, artist_name).await,
    };
    let Some(mid) = mid else {
        return Ok(None);
    };
    let resp = fetch_singer_detail_raw(client, &mid, limit).await?;
    let name = resp
        .get("singer_name")
        .or_else(|| resp.pointer("/basic_info/name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(artist_name)
        .to_string();
    let hot_songs = resp
        .get("songlist")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_song_value)
                .take(limit)
                .collect()
        })
        .unwrap_or_default();
    Ok(Some(QqArtistPayload {
        artist: StreamingArtist {
            platform: StreamingPlatform::Tx,
            id: mid.clone(),
            name,
            image_url: singer_cover(&mid),
            web_url: Some(format!("https://y.qq.com/n/ryqq/singer/{mid}")),
            source: None,
        },
        description: resp
            .get("singer_brief")
            .or_else(|| resp.get("desc"))
            .or_else(|| resp.pointer("/basic_info/desc"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        album_count: resp
            .get("total_album")
            .or_else(|| resp.get("albumNum"))
            .and_then(Value::as_u64)
            .map(|n| n as u32),
        song_count: resp
            .get("total_song")
            .or_else(|| resp.get("songNum"))
            .and_then(Value::as_u64)
            .map(|n| n as u32),
        hot_songs,
    }))
}

pub async fn fetch_artist_albums(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingAlbum>, String> {
    let mid = match artist_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.bytes().all(|b| b.is_ascii_digit()))
    {
        Some(m) => Some(m.to_string()),
        None => find_singer_mid(client, artist_name).await,
    };
    if let Some(mid) = mid {
        if let Ok(data) = qq_request(
            client,
            "GetAlbumList",
            "music.musichallAlbum.AlbumListServer",
            json!({
                "singerMid": mid,
                "order": 0,
                "begin": 0,
                "num": limit.clamp(1, 50),
                "songNumTag": 0,
                "singerID": 0,
            }),
            SEARCH_TIMEOUT,
        )
        .await
        {
            let albums: Vec<StreamingAlbum> = data
                .get("albumList")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(parse_qq_album_item)
                        .take(limit)
                        .collect()
                })
                .unwrap_or_default();
            if !albums.is_empty() {
                return Ok(albums);
            }
        }
    }
    let data = qq_search(
        client,
        artist_name,
        2,
        1,
        limit.min(30) as u32,
        SEARCH_TIMEOUT,
    )
    .await?;
    let albums = data
        .pointer("/body/item_album")
        .or_else(|| data.pointer("/body/album/list"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_qq_album_item)
                .take(limit)
                .collect()
        })
        .unwrap_or_default();
    Ok(albums)
}

pub async fn fetch_album_detail_by_mid(
    client: &reqwest::Client,
    mid: &str,
) -> Result<Option<(StreamingAlbum, Vec<StreamingTrack>)>, String> {
    let trimmed = mid.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let detail = qq_request(
        client,
        "GetAlbumDetail",
        "music.musichallAlbum.AlbumInfoServer",
        json!({ "albumMid": trimmed }),
        SEARCH_TIMEOUT,
    )
    .await?;
    let name = detail
        .pointer("/basicInfo/albumName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_default()
        .to_string();
    let (artists, artist_ids) = extract_qq_album_artists(&detail);
    let release_date = detail
        .pointer("/basicInfo/publishDate")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    let genres = parse_qq_genres(detail.pointer("/basicInfo/genre"));
    let mut songs = fetch_qq_album_songs(client, trimmed)
        .await
        .unwrap_or_default()
        .into_iter()
        .enumerate()
        .map(|(idx, mut t)| {
            if t.album.is_none() && !name.is_empty() {
                t.album = Some(name.clone());
            }
            if t.album_id.is_none() {
                t.album_id = Some(trimmed.to_string());
            }
            if t.cover_url.is_none() {
                t.cover_url = album_cover(trimmed);
            }
            if t.year.is_none() {
                t.year = year;
            }
            if t.release_date.is_none() {
                t.release_date = release_date.clone();
            }
            if t.track_number.is_none() {
                t.track_number = Some((idx + 1) as u32);
            }
            if t.genres.is_empty() && !genres.is_empty() {
                t.genres = genres.clone();
            }
            t
        })
        .collect::<Vec<_>>();
    if songs.len() > 1 {
        let all_same_or_missing = songs
            .iter()
            .all(|s| s.track_number.is_none() || s.track_number == Some(1));
        if all_same_or_missing {
            for (idx, s) in songs.iter_mut().enumerate() {
                s.track_number = Some((idx + 1) as u32);
            }
        }
    }
    let resolved_name = if name.is_empty() {
        songs
            .iter()
            .find_map(|s| s.album.clone())
            .unwrap_or_default()
    } else {
        name
    };
    if resolved_name.is_empty() && songs.is_empty() {
        return Ok(None);
    }
    let song_count = detail
        .pointer("/basicInfo/totalNum")
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32)
        .or_else(|| (!songs.is_empty()).then_some(songs.len() as u32));
    let total_ms: u64 = songs.iter().filter_map(|s| s.duration_ms).sum();
    let album = StreamingAlbum {
        platform: StreamingPlatform::Tx,
        id: trimmed.to_string(),
        name: resolved_name,
        artists,
        artist_ids,
        cover_url: album_cover(trimmed),
        year,
        release_date,
        song_count,
        duration_ms: (total_ms > 0).then_some(total_ms),
        release_type: Some("album".into()),
        record_label: detail
            .pointer("/company/name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        description: detail
            .pointer("/basicInfo/desc")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        genres,
        web_url: Some(format!("https://y.qq.com/n/ryqq/albumDetail/{trimmed}")),
    };
    Ok(Some((album, songs)))
}

pub(crate) async fn find_singer_mid(client: &reqwest::Client, name: &str) -> Option<String> {
    let data = qq_search(client, name, 1, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let meta = parse_artist_enrich_response(&data, name)?;
    meta.platform_ids.get("tx").cloned()
}

pub async fn fetch_artist_top_songs(
    client: &reqwest::Client,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingTrack>, String> {
    let Some(mid) = find_singer_mid(client, artist_name).await else {
        let (items, _) = search_songs(client, artist_name, 1, limit as u32).await?;
        let target = artist_name.trim().to_ascii_lowercase();
        return Ok(items
            .into_iter()
            .filter(|t| {
                t.artists
                    .iter()
                    .any(|a| a.trim().to_ascii_lowercase().contains(&target))
            })
            .take(limit)
            .collect());
    };
    let data = qq_request(
        client,
        "get_singer_detail_info",
        "music.web_singer_info_svr",
        json!({
            "singermid": mid,
            "order": "listen",
            "begin": 0,
            "num": limit.clamp(1, 30),
        }),
        SEARCH_TIMEOUT,
    )
    .await;
    if let Ok(resp) = data {
        if let Some(songs) = resp.get("songlist").and_then(Value::as_array) {
            let parsed: Vec<StreamingTrack> = songs.iter().filter_map(parse_song_value).collect();
            if !parsed.is_empty() {
                return Ok(parsed.into_iter().take(limit).collect());
            }
        }
    }
    let (items, _) = search_songs(client, artist_name, 1, limit as u32).await?;
    let target = artist_name.trim().to_ascii_lowercase();
    Ok(items
        .into_iter()
        .filter(|t| {
            t.artists
                .iter()
                .any(|a| a.trim().to_ascii_lowercase().contains(&target))
        })
        .take(limit)
        .collect())
}

pub async fn fetch_similar_artists(
    client: &reqwest::Client,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingArtist>, String> {
    let Some(mid) = find_singer_mid(client, artist_name).await else {
        return Ok(Vec::new());
    };
    let resp = client
        .get("https://c.y.qq.com/v8/fcg-bin/fcg_v8_simsinger.fcg")
        .timeout(SEARCH_TIMEOUT)
        .header("Referer", "https://y.qq.com/")
        .query(&[
            ("singer_mid", mid.as_str()),
            ("start", "0"),
            ("num", &limit.clamp(1, 20).to_string()),
            ("format", "json"),
            ("utf8", "1"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("QQ simsinger HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let items = data
        .pointer("/singers/items")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    Ok(items
        .iter()
        .filter_map(|s| {
            let smid = s
                .get("mid")
                .and_then(Value::as_str)
                .filter(|x| !x.is_empty())?
                .to_string();
            let name = s.get("name").and_then(Value::as_str)?.trim().to_string();
            if name.is_empty() {
                return None;
            }
            Some(StreamingArtist {
                platform: StreamingPlatform::Tx,
                web_url: Some(format!("https://y.qq.com/n/ryqq/singer/{smid}")),
                image_url: singer_cover(&smid),
                id: smid,
                name,
                source: None,
            })
        })
        .take(limit)
        .collect())
}

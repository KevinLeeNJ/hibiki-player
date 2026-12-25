use super::{
    backfill_album_tracks, date_year_field, extract_named_list, extract_year,
    filter_tracks_by_artist, finalize_album_stats, id_field, is_placeholder_image_url,
    pick_best_match, pick_best_match_ranked, push_unique_aliases, quality_flac, quality_hires,
    quality_mp3, search_best_song_match, send_json, str_field, track_and_album_to_enriched,
    u32_field, u64_field, ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, normalize_match_text, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingArtist, StreamingPlatform,
    StreamingTrack,
};
use crate::streaming::song_match::{
    first_artist_hint, is_unknown_album, pick_artist_id_from_tracks,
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

fn is_valid_mid(s: &str) -> bool {
    !s.is_empty() && !s.bytes().all(|b| b.is_ascii_digit())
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
                if let Some(s) = item.as_str().or_else(|| {
                    item.get("name")
                        .or_else(|| item.get("title"))
                        .and_then(Value::as_str)
                }) {
                    push_raw(s);
                }
            }
        }
        _ => {}
    }
    out
}

pub fn parse_song_value(raw: &Value) -> Option<StreamingTrack> {
    let v = raw.get("songInfo").unwrap_or(raw);
    let song_mid = str_field(v, &["mid", "songmid"]);
    let id = song_mid
        .clone()
        .or_else(|| id_field(v, &["id", "songid"]))?;
    let title = str_field(v, &["name", "songname"])?;
    let (artists, artist_ids) = v
        .get("singer")
        .and_then(Value::as_array)
        .map(|arr| extract_named_list(arr, &["name"], &["mid", "id"]))
        .unwrap_or_default();
    let album_obj = v.get("album");
    let album = album_obj
        .and_then(|a| str_field(a, &["name"]))
        .or_else(|| str_field(v, &["albumname"]));
    let album_mid = album_obj
        .and_then(|a| str_field(a, &["mid"]))
        .or_else(|| str_field(v, &["albummid"]))
        .unwrap_or_default();
    let (year, release_date) = date_year_field(v, &["time_public"]);
    let mut qualities = Vec::new();
    let has_size = |ptr: &str, legacy: Option<&str>| {
        v.pointer(ptr)
            .or_else(|| legacy.and_then(|k| v.get(k)))
            .and_then(Value::as_u64)
            .unwrap_or(0)
            > 0
    };
    if has_size("/file/size_hires", None) {
        qualities.push(quality_hires());
    }
    if has_size("/file/size_flac", Some("sizeflac")) {
        qualities.push(quality_flac());
    }
    if has_size("/file/size_320mp3", Some("size320")) {
        qualities.push(quality_mp3(320));
    }
    let mut aliases = Vec::new();
    push_unique_aliases(
        &mut aliases,
        &title,
        ["subtitle", "title"]
            .into_iter()
            .filter_map(|k| str_field(v, &[k])),
    );
    Some(StreamingTrack {
        platform: StreamingPlatform::Tx,
        clean_title: clean_title(&title),
        title,
        aliases,
        artists,
        artist_ids,
        album,
        album_id: (!album_mid.is_empty()).then(|| album_mid.clone()),
        duration_ms: u64_field(v, &["interval"]).map(|secs| secs * 1000),
        cover_url: album_cover(&album_mid),
        year,
        release_date,
        track_number: u32_field(v, &["index_album", "belongCD"]),
        genres: parse_qq_genres(v.get("genre")),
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
    let data = send_json(
        client
            .post(API_URL)
            .timeout(timeout)
            .header("Cookie", "tmeLoginType=-1;")
            .header("User-Agent", "okhttp/3.14.9")
            .json(&body),
        "QQ Music",
    )
    .await?;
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
        .or_else(|| data.pointer("/body/item_singer"))
        .or_else(|| data.pointer("/body/singer/list"))
        .and_then(Value::as_array)?;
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
    let mid = str_field(singer, &["singerMID", "singer_mid"]).unwrap_or_default();
    let direct_pic = singer
        .get("singerPic")
        .or_else(|| singer.get("singer_pic"))
        .and_then(Value::as_str)
        .filter(|u| !is_placeholder_image_url(u))
        .map(|u| u.replace("T001R150x150", "T001R500x500"));
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(direct_pic).or_else(|| singer_cover(&mid)),
        ..Default::default()
    };
    if !mid.is_empty() {
        meta.platform_ids.insert("tx".into(), mid);
    }
    Some(meta)
}

pub async fn search_and_match_song(
    client: &reqwest::Client,
    hint: &SongAnchorHint,
) -> Option<StreamingTrack> {
    search_best_song_match(hint, |keyword, limit| async move {
        qq_search(client, &keyword, 7, 1, limit, ENRICH_TIMEOUT)
            .await
            .ok()
            .map(|data| parse_search_response(&data).0)
    })
    .await
}

pub fn enrich_artist_by_mid(mid: &str) -> Option<EnrichedMetadata> {
    let trimmed = mid.trim();
    if !is_valid_mid(trimmed) {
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
    let list = detail
        .pointer("/singer/singerList")
        .or_else(|| detail.pointer("/basicInfo/singer"))
        .or_else(|| detail.get("singer"))
        .and_then(Value::as_array);
    if let Some(arr) = list {
        let (artists, artist_ids) =
            extract_named_list(arr, &["name", "singerName"], &["mid", "singerMid"]);
        if !artists.is_empty() {
            return (artists, artist_ids);
        }
    }
    if let Some(name) = detail
        .pointer("/basicInfo/singerName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let mid = detail
            .pointer("/basicInfo/singerMid")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        return (vec![name.to_string()], vec![mid]);
    }
    (Vec::new(), Vec::new())
}

fn extract_basic_str(detail: &Value, ptr: &str) -> Option<String> {
    detail
        .pointer(ptr)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

async fn fetch_qq_album_detail_raw(
    client: &reqwest::Client,
    mid: &str,
    timeout: Duration,
) -> Result<Value, String> {
    qq_request(
        client,
        "GetAlbumDetail",
        "music.musichallAlbum.AlbumInfoServer",
        json!({ "albumMid": mid }),
        timeout,
    )
    .await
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
    Ok(data
        .get("songList")
        .or_else(|| data.get("songlist"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song_value).collect())
        .unwrap_or_default())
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
    if let Ok(detail) = fetch_qq_album_detail_raw(client, mid, ENRICH_TIMEOUT).await {
        meta.description = meta
            .description
            .or_else(|| extract_basic_str(&detail, "/basicInfo/desc"));
        meta.record_label = meta
            .record_label
            .or_else(|| extract_basic_str(&detail, "/company/name"));
        meta.album_name = meta
            .album_name
            .or_else(|| extract_basic_str(&detail, "/basicInfo/albumName"));
        let (artists, _) = extract_qq_album_artists(&detail);
        if !artists.is_empty() {
            meta.artists = artists;
        }
        meta.track_count = meta.track_count.or_else(|| {
            detail
                .pointer("/basicInfo/totalNum")
                .or_else(|| detail.pointer("/basicInfo/songNum"))
                .and_then(Value::as_u64)
                .filter(|&n| n > 0)
                .map(|n| n as u32)
        });
        let genres = parse_qq_genres(detail.pointer("/basicInfo/genre"));
        if !genres.is_empty() {
            meta.genres = genres;
        }
        if meta.language.is_none() {
            meta.language = extract_basic_str(&detail, "/basicInfo/lan")
                .or_else(|| extract_basic_str(&detail, "/basicInfo/language"));
        }
        if meta.release_date.is_none() {
            let pub_time =
                extract_basic_str(&detail, "/basicInfo/publishDate").filter(|s| s.len() >= 4);
            meta.year = meta
                .year
                .or_else(|| pub_time.as_deref().and_then(extract_year));
            meta.release_date = pub_time;
        }
    }
    if let Ok(songs) = fetch_qq_album_songs(client, mid).await {
        if meta.track_count.is_none() && !songs.is_empty() {
            meta.track_count = Some(songs.len() as u32);
        }
        for (idx, song) in songs.iter().enumerate() {
            let key = normalize_match_text(&song.title);
            if !key.is_empty() {
                meta.track_numbers
                    .entry(key)
                    .or_insert(song.track_number.unwrap_or((idx + 1) as u32));
            }
        }
    }
    Some(meta)
}

async fn fetch_singer_detail_raw(
    client: &reqwest::Client,
    mid: &str,
    limit: usize,
    timeout: Duration,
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
        timeout,
    )
    .await
}

fn extract_singer_brief(detail: &Value) -> Option<String> {
    str_field(detail, &["singer_brief", "desc"])
        .or_else(|| extract_basic_str(detail, "/basic_info/desc"))
}

pub async fn enrich_artist_detail_by_mid(
    client: &reqwest::Client,
    mid: &str,
) -> Option<EnrichedMetadata> {
    let mut meta = enrich_artist_by_mid(mid)?;
    if let Ok(detail) = fetch_singer_detail_raw(client, mid, 5, ENRICH_TIMEOUT).await {
        meta.description = extract_singer_brief(&detail);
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
            meta.description = meta.description.or(detail.description);
            meta.image_url = meta.image_url.or(detail.image_url);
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
    let mid = str_field(&album, &["albumMID", "album_mid", "albummid"]).unwrap_or_default();
    let pub_time = str_field(&album, &["publicTime", "public_time", "publish_date"]);
    let mut meta = if !mid.is_empty() && !needs_details {
        let mut m = EnrichedMetadata {
            image_url: album_cover(&mid),
            ..Default::default()
        };
        m.platform_ids.insert("tx".into(), mid);
        m
    } else if !mid.is_empty() {
        fetch_album_by_mid(client, &mid, None)
            .await
            .unwrap_or_default()
    } else {
        EnrichedMetadata::default()
    };
    meta.year = meta
        .year
        .or_else(|| pub_time.as_deref().and_then(extract_year));
    meta.release_date = meta
        .release_date
        .or_else(|| pub_time.filter(|s| s.len() >= 4));
    meta.track_count = meta
        .track_count
        .or_else(|| u32_field(&album, &["song_count", "song_num"]));
    Some(meta)
}

async fn search_album_candidate(
    client: &reqwest::Client,
    album_name: &str,
    artist_name: Option<&str>,
) -> Option<Value> {
    let pick = |data: &Value| {
        let albums = data
            .pointer("/body/item_album")
            .or_else(|| data.pointer("/body/album/list"))
            .and_then(Value::as_array)?;
        pick_best_match(albums, album_name, |x| {
            x.get("albumName")
                .or_else(|| x.get("album_name"))
                .or_else(|| x.get("name"))
                .and_then(Value::as_str)
        })
        .cloned()
    };
    if let Some(a) = first_artist_hint(artist_name) {
        let keyword = format!("{a} {album_name}");
        if let Ok(data) = qq_search(client, &keyword, 2, 1, 3, ENRICH_TIMEOUT).await {
            if let Some(hit) = pick(&data) {
                return Some(hit);
            }
        }
    }
    let data = qq_search(client, album_name, 2, 1, 3, ENRICH_TIMEOUT)
        .await
        .ok()?;
    pick(&data)
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct QqSongGenreInfo {
    pub genres: Vec<String>,
    pub language: Option<String>,
    pub album_name: Option<String>,
}

pub fn parse_qq_song_detail_genre_info(data: &Value) -> QqSongGenreInfo {
    let extract_vals = |ptr: &str| -> Vec<String> {
        data.pointer(ptr)
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.get("value").and_then(Value::as_str))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default()
    };
    let genres = extract_vals("/info/genre/content");
    let language = extract_vals("/info/lan/content").into_iter().next();
    let album_name = extract_vals("/info/album/content").into_iter().next();
    QqSongGenreInfo {
        genres,
        language,
        album_name,
    }
}

/// Fetches structured per-song genre and language from QQ Music's `get_song_detail_yqq`.
pub async fn fetch_song_genre_info(
    client: &reqwest::Client,
    hint: &SongAnchorHint,
) -> Option<QqSongGenreInfo> {
    let track = search_and_match_song(client, hint).await?;
    let song_mid = track
        .extra
        .get("mid")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&track.id);
    let data = qq_request(
        client,
        "get_song_detail_yqq",
        "music.pf_song_detail_svr",
        json!({ "song_mid": song_mid, "song_id": 0 }),
        ENRICH_TIMEOUT,
    )
    .await
    .ok()?;
    let mut info = parse_qq_song_detail_genre_info(&data);
    if info.album_name.is_none() {
        info.album_name = track.album;
    }
    Some(info)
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
    Some(track_and_album_to_enriched(
        "tx",
        track,
        album_meta.as_ref(),
    ))
}

pub struct QqArtistPayload {
    pub artist: StreamingArtist,
    pub description: Option<String>,
    pub album_count: Option<u32>,
    pub song_count: Option<u32>,
    pub hot_songs: Vec<StreamingTrack>,
}

fn parse_qq_album_item(v: &Value) -> Option<StreamingAlbum> {
    let mid = str_field(v, &["albumMid", "albumMID", "album_mid", "albummid"])?;
    let name = str_field(v, &["albumName", "album_name", "name"])?;
    let (artists, artist_ids) = v
        .get("singerList")
        .or_else(|| v.get("singers"))
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .map(|arr| extract_named_list(arr, &["singerName", "name"], &["singerMid", "mid"]))
        .unwrap_or_else(|| {
            str_field(v, &["singerName", "singer_name"])
                .map(|sn| {
                    let ids = str_field(v, &["singerMid", "singer_mid"])
                        .into_iter()
                        .collect();
                    (vec![sn], ids)
                })
                .unwrap_or_default()
        });
    let (year, release_date) = date_year_field(v, &["publishDate", "publicTime", "public_time"]);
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
        song_count: u32_field(v, &["totalNum", "song_count", "song_num"]),
        duration_ms: None,
        release_type,
        record_label: None,
        description: None,
        genres: Vec::new(),
    })
}

async fn resolve_singer_mid(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    artist_name: &str,
) -> Option<String> {
    match artist_id.map(str::trim).filter(|s| is_valid_mid(s)) {
        Some(m) => Some(m.to_string()),
        None => find_singer_mid(client, artist_name).await,
    }
}

pub async fn fetch_artist_detail(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    artist_name: &str,
    limit: usize,
) -> Result<Option<QqArtistPayload>, String> {
    let Some(mid) = resolve_singer_mid(client, artist_id, artist_name).await else {
        return Ok(None);
    };
    let resp = fetch_singer_detail_raw(client, &mid, limit, ENRICH_TIMEOUT).await?;
    let name = str_field(&resp, &["singer_name"])
        .or_else(|| extract_basic_str(&resp, "/basic_info/name"))
        .unwrap_or_else(|| artist_name.to_string());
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
        description: extract_singer_brief(&resp),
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
    if let Some(mid) = resolve_singer_mid(client, artist_id, artist_name).await {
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
    Ok(data
        .pointer("/body/item_album")
        .or_else(|| data.pointer("/body/album/list"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_qq_album_item)
                .take(limit)
                .collect()
        })
        .unwrap_or_default())
}

pub async fn fetch_album_detail_by_mid(
    client: &reqwest::Client,
    mid: &str,
) -> Result<Option<(StreamingAlbum, Vec<StreamingTrack>)>, String> {
    let trimmed = mid.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let detail = fetch_qq_album_detail_raw(client, trimmed, SEARCH_TIMEOUT).await?;
    let name = extract_basic_str(&detail, "/basicInfo/albumName").unwrap_or_default();
    let (artists, artist_ids) = extract_qq_album_artists(&detail);
    let release_date =
        extract_basic_str(&detail, "/basicInfo/publishDate").filter(|s| s.len() >= 4);
    let year = release_date.as_deref().and_then(extract_year);
    let genres = parse_qq_genres(detail.pointer("/basicInfo/genre"));
    let mut album = StreamingAlbum {
        platform: StreamingPlatform::Tx,
        id: trimmed.to_string(),
        name,
        artists,
        artist_ids,
        cover_url: album_cover(trimmed),
        year,
        release_date,
        song_count: detail
            .pointer("/basicInfo/totalNum")
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .map(|n| n as u32),
        duration_ms: None,
        release_type: Some("album".into()),
        record_label: extract_basic_str(&detail, "/company/name"),
        description: extract_basic_str(&detail, "/basicInfo/desc"),
        genres,
        web_url: Some(format!("https://y.qq.com/n/ryqq/albumDetail/{trimmed}")),
    };
    let mut songs = fetch_qq_album_songs(client, trimmed)
        .await
        .unwrap_or_default();
    backfill_album_tracks(&mut songs, &album, true);
    if album.name.is_empty() {
        album.name = songs
            .iter()
            .find_map(|s| s.album.clone())
            .unwrap_or_default();
    }
    if album.name.is_empty() && songs.is_empty() {
        return Ok(None);
    }
    finalize_album_stats(&mut album, &songs);
    Ok(Some((album, songs)))
}

pub(crate) async fn find_singer_mid(client: &reqwest::Client, name: &str) -> Option<String> {
    let data = qq_search(client, name, 1, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    parse_artist_enrich_response(&data, name)?
        .platform_ids
        .get("tx")
        .cloned()
}

pub async fn fetch_artist_top_songs(
    client: &reqwest::Client,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingTrack>, String> {
    if let Some(mid) = find_singer_mid(client, artist_name).await {
        if let Ok(resp) = fetch_singer_detail_raw(client, &mid, limit, SEARCH_TIMEOUT).await {
            if let Some(songs) = resp.get("songlist").and_then(Value::as_array) {
                let parsed: Vec<StreamingTrack> =
                    songs.iter().filter_map(parse_song_value).collect();
                if !parsed.is_empty() {
                    return Ok(parsed.into_iter().take(limit).collect());
                }
            }
        }
    }
    let (items, _) = search_songs(client, artist_name, 1, limit as u32).await?;
    Ok(filter_tracks_by_artist(items, artist_name, limit))
}

pub async fn fetch_similar_artists(
    client: &reqwest::Client,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingArtist>, String> {
    let Some(mid) = find_singer_mid(client, artist_name).await else {
        return Ok(Vec::new());
    };
    let data = send_json(
        client
            .get("https://c.y.qq.com/v8/fcg-bin/fcg_v8_simsinger.fcg")
            .timeout(SEARCH_TIMEOUT)
            .header("Referer", "https://y.qq.com/")
            .query(&[
                ("singer_mid", mid.as_str()),
                ("start", "0"),
                ("num", &limit.clamp(1, 20).to_string()),
                ("format", "json"),
                ("utf8", "1"),
            ]),
        "QQ simsinger",
    )
    .await?;
    Ok(data
        .pointer("/singers/items")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    let smid = str_field(s, &["mid"])?;
                    let name = str_field(s, &["name"])?;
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
                .collect()
        })
        .unwrap_or_default())
}

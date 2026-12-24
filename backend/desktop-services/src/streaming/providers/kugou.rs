use super::{
    album_query_keyword, date_year_field, extract_named_list, filter_tracks_by_album,
    finalize_album_stats, id_field, is_placeholder_image_url, pick_best_match, push_unique_aliases,
    quality_flac, quality_hires, quality_mp3, safe_name_hint, search_best_song_match, send_json,
    send_json_opt, split_artist_names, split_simple_artists, str_field,
    track_and_album_to_enriched, u32_field, u64_field, ProviderArtistDetail, DESKTOP_UA,
    ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, normalize_match_text, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingArtist, StreamingPlatform,
    StreamingTrack,
};
use crate::streaming::song_match::is_unknown_album;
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

fn has_non_empty_str(v: &Value, key: &str) -> bool {
    v.get(key)
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
}

fn album_web_url(album_id: &str) -> String {
    format!("https://www.kugou.com/album/info/{album_id}.html")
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
            items.extend(grp.iter().take(2).filter_map(parse_song_value));
        }
    }
    let total = data
        .pointer("/data/total")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    (items, total as usize > lists.len())
}

pub fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let hash = str_field(v, &["FileHash", "hash"])?;
    let title = v
        .get("SongName")
        .or_else(|| v.get("songname"))
        .and_then(Value::as_str)
        .map(clean_title)
        .filter(|s| !s.is_empty())?;
    let (mut artists, artist_ids) = v
        .get("Singers")
        .and_then(Value::as_array)
        .map(|arr| extract_named_list(arr, &["name"], &["id"]))
        .unwrap_or_default();
    if artists.is_empty() {
        artists = v
            .get("SingerName")
            .and_then(Value::as_str)
            .map(split_simple_artists)
            .unwrap_or_default();
    }
    let mut qualities = Vec::new();
    if has_non_empty_str(v, "ResFileHash") {
        qualities.push(quality_hires());
    }
    if has_non_empty_str(v, "SQFileHash") {
        qualities.push(quality_flac());
    }
    if has_non_empty_str(v, "HQFileHash") {
        qualities.push(quality_mp3(320));
    }
    let (year, release_date) = date_year_field(v, &["PublishTime"]);
    let genres = str_field(v, &["Genre", "genre", "Tag"])
        .map(|s| split_genre_string(&s))
        .unwrap_or_default();
    let mut aliases = Vec::new();
    let alias_candidates = ["OriSongName", "Suffix"].into_iter().filter_map(|key| {
        v.get(key).and_then(Value::as_str).map(|raw| {
            raw.trim()
                .trim_matches(|c| c == '(' || c == ')' || c == '（' || c == '）')
                .to_string()
        })
    });
    push_unique_aliases(&mut aliases, &title, alias_candidates);
    Some(StreamingTrack {
        platform: StreamingPlatform::Kg,
        clean_title: title.clone(),
        title,
        aliases,
        artists,
        artist_ids,
        album: str_field(v, &["AlbumName"]),
        album_id: id_field(v, &["AlbumID"]),
        duration_ms: u64_field(v, &["Duration", "duration"]).map(|s| s * 1000),
        cover_url: normalize_kugou_img(v.get("Image").and_then(Value::as_str)),
        year,
        release_date,
        track_number: u32_field(v, &["Track", "AlbumIndex", "track_no"]),
        genres,
        description: None,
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
    params.insert(
        "signature".into(),
        md5_hex(&format!("{SIGNATURE_SALT}{payload}{SIGNATURE_SALT}")),
    );
    send_json(
        client
            .get(SEARCH_URL)
            .timeout(timeout)
            .query(&params)
            .header("KG-CLIENTTIMEMS", ms.to_string())
            .header("KG-RC", "1")
            .header("KG-Rec", "1")
            .header("mid", &mid)
            .header("x-router", "complexsearch.kugou.com")
            .header("User-Agent", "Android14-1070-11070-201-0-SearchSong-wifi"),
        "Kugou",
    )
    .await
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

async fn resolve_singer_id(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    name: &str,
) -> Option<String> {
    if let Some(id) = artist_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
    {
        return Some(id.to_string());
    }
    find_kugou_singer_id(client, name).await
}

async fn fetch_kugou_singer_info(client: &reqwest::Client, sid: &str) -> Option<Value> {
    let data = send_json_opt(
        client
            .get("https://mobilecdn.kugou.com/api/v3/singer/info")
            .timeout(ENRICH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[("singerid", sid)]),
    )
    .await?;
    data.get("data").cloned()
}

pub async fn enrich_artist(client: &reqwest::Client, name: &str) -> Option<EnrichedMetadata> {
    let data = send_json_opt(
        client
            .get("https://mobilecdn.kugou.com/api/v3/search/singer")
            .timeout(ENRICH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[("keyword", name), ("page", "1"), ("pagesize", "5")]),
    )
    .await?;
    let singers = data.pointer("/data/info").and_then(Value::as_array)?;
    let singer = pick_best_match(singers, name, |s| {
        s.get("singername").and_then(Value::as_str)
    })?;
    let id = id_field(singer, &["singerid"])?;
    let mut image_url = normalize_kugou_img(singer.get("imgurl").and_then(Value::as_str))
        .filter(|u| !is_placeholder_image_url(u));
    let mut description = None;
    if let Some(info) = fetch_kugou_singer_info(client, &id).await {
        if image_url.is_none() {
            image_url = normalize_kugou_img(info.get("imgurl").and_then(Value::as_str))
                .filter(|u| !is_placeholder_image_url(u));
        }
        description = str_field(&info, &["intro"]);
    }
    let mut meta = EnrichedMetadata {
        image_url,
        description,
        ..Default::default()
    };
    meta.platform_ids.insert("kg".into(), id);
    Some(meta)
}

async fn fetch_kugou_album_info(
    client: &reqwest::Client,
    album_id: &str,
) -> Option<StreamingAlbum> {
    let data = send_json_opt(
        client
            .get("https://mobilecdn.kugou.com/api/v3/album/info")
            .timeout(ENRICH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[("albumid", album_id)]),
    )
    .await?;
    let info = data.get("data")?;
    let name = str_field(info, &["albumname"])?;
    let (year, release_date) = date_year_field(info, &["publishtime"]);
    Some(StreamingAlbum {
        platform: StreamingPlatform::Kg,
        id: album_id.to_string(),
        name,
        artists: info
            .get("singername")
            .and_then(Value::as_str)
            .map(split_simple_artists)
            .unwrap_or_default(),
        artist_ids: Vec::new(),
        cover_url: normalize_kugou_img(info.get("imgurl").and_then(Value::as_str)),
        year,
        release_date,
        song_count: u32_field(info, &["songcount"]),
        duration_ms: None,
        release_type: Some("album".into()),
        record_label: str_field(info, &["company"]),
        description: str_field(info, &["intro"]),
        genres: str_field(info, &["genre"])
            .map(|s| split_genre_string(&s))
            .unwrap_or_default(),
        web_url: Some(album_web_url(album_id)),
    })
}

pub async fn enrich_song(
    client: &reqwest::Client,
    hint: &SongAnchorHint,
) -> Option<EnrichedMetadata> {
    let track = search_best_song_match(hint, |keyword, limit| async move {
        kugou_song_search(client, &keyword, 1, limit, ENRICH_TIMEOUT)
            .await
            .ok()
            .map(|data| parse_search_response(&data).0)
    })
    .await?;
    let album_info = match track.album_id.as_deref() {
        Some(aid) => fetch_kugou_album_info(client, aid).await,
        None => None,
    };
    let album_meta = album_info.as_ref().map(|a| EnrichedMetadata {
        image_url: a.cover_url.clone(),
        year: a.year,
        release_date: a.release_date.clone(),
        description: a.description.clone(),
        genres: a.genres.clone(),
        ..Default::default()
    });
    let mut meta = track_and_album_to_enriched("kg", track.clone(), album_meta.as_ref());
    if meta.image_url.is_none() {
        meta.image_url = album_info.as_ref().and_then(|a| a.cover_url.clone());
    }
    if meta.year.is_none() {
        meta.year = album_info.as_ref().and_then(|a| a.year);
    }
    if !track.genres.is_empty() {
        meta.genres = track.genres;
    }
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
    let keyword = album_query_keyword(album_name, artist_name);
    let data = kugou_song_search(client, &keyword, 1, 10, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let (items, _) = parse_search_response(&data);
    let track = pick_best_match(&items, album_name, |t| t.album.as_deref())?;
    let album_info = match track.album_id.as_deref() {
        Some(aid) => fetch_kugou_album_info(client, aid).await,
        None => None,
    };
    let mut meta = EnrichedMetadata {
        image_url: album_info
            .as_ref()
            .and_then(|a| a.cover_url.clone())
            .or_else(|| track.cover_url.clone()),
        year: album_info.as_ref().and_then(|a| a.year).or(track.year),
        release_date: album_info
            .as_ref()
            .and_then(|a| a.release_date.clone())
            .or_else(|| track.release_date.clone()),
        album_name: album_info
            .as_ref()
            .map(|a| a.name.clone())
            .or_else(|| track.album.clone()),
        artists: album_info
            .as_ref()
            .map(|a| a.artists.clone())
            .filter(|a| !a.is_empty())
            .unwrap_or_else(|| track.artists.clone()),
        track_count: album_info.as_ref().and_then(|a| a.song_count),
        record_label: album_info.as_ref().and_then(|a| a.record_label.clone()),
        description: album_info.as_ref().and_then(|a| a.description.clone()),
        genres: album_info
            .as_ref()
            .map(|a| a.genres.clone())
            .filter(|g| !g.is_empty())
            .unwrap_or_else(|| track.genres.clone()),
        ..Default::default()
    };
    for (idx, item) in items.iter().enumerate() {
        if item.album.as_deref() == track.album.as_deref() {
            let key = normalize_match_text(&item.title);
            if !key.is_empty() {
                meta.track_numbers
                    .entry(key)
                    .or_insert(item.track_number.unwrap_or((idx + 1) as u32));
            }
        }
    }
    if let Some(aid) = &track.album_id {
        meta.platform_ids.insert("kg".into(), aid.clone());
    }
    Some(meta)
}

async fn fetch_kugou_album_songs(
    client: &reqwest::Client,
    album_id: &str,
    album: Option<&StreamingAlbum>,
) -> Vec<StreamingTrack> {
    let Some(data) = send_json_opt(
        client
            .get("https://mobilecdn.kugou.com/api/v3/album/song")
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[("albumid", album_id), ("page", "1"), ("pagesize", "100")]),
    )
    .await
    else {
        return Vec::new();
    };
    let Some(list) = data.pointer("/data/info").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut tracks: Vec<StreamingTrack> = list.iter().filter_map(parse_kugou_simple_song).collect();
    if let Some(a) = album {
        super::backfill_album_tracks(&mut tracks, a, false);
    } else {
        for (idx, t) in tracks.iter_mut().enumerate() {
            if t.album_id.is_none() {
                t.album_id = Some(album_id.to_string());
            }
            if t.track_number.is_none() {
                t.track_number = Some((idx + 1) as u32);
            }
        }
    }
    tracks
}

fn parse_kugou_simple_song(v: &Value) -> Option<StreamingTrack> {
    let hash = str_field(v, &["hash", "FileHash"])?;
    let filename = v
        .get("filename")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let (fname_artist, fname_title) = filename
        .split_once(" - ")
        .map(|(a, t)| (a.trim(), t.trim()))
        .unwrap_or(("", filename.trim()));
    let title = v
        .get("songname")
        .or_else(|| v.get("SongName"))
        .and_then(Value::as_str)
        .map(clean_title)
        .filter(|s| !s.is_empty())
        .or_else(|| (!fname_title.is_empty()).then(|| clean_title(fname_title)))?;
    let artists = if !fname_artist.is_empty() {
        split_artist_names(fname_artist)
    } else {
        v.get("singername")
            .and_then(Value::as_str)
            .map(split_artist_names)
            .unwrap_or_default()
    };
    let mut qualities = Vec::new();
    if has_non_empty_str(v, "sqhash") {
        qualities.push(quality_flac());
    }
    if has_non_empty_str(v, "320hash") {
        qualities.push(quality_mp3(320));
    }
    Some(StreamingTrack {
        platform: StreamingPlatform::Kg,
        id: hash.clone(),
        clean_title: clean_title(&title),
        title,
        aliases: Vec::new(),
        artists,
        artist_ids: Vec::new(),
        album: str_field(v, &["album_name"]),
        album_id: id_field(v, &["album_id", "AlbumID"]),
        duration_ms: u64_field(v, &["duration", "Duration"]).map(|s| s * 1000),
        cover_url: normalize_kugou_img(v.get("imgurl").and_then(Value::as_str)),
        year: None,
        release_date: None,
        track_number: u32_field(v, &["track_no", "Track"]),
        genres: Vec::new(),
        description: None,
        qualities,
        page_count: None,
        web_url: Some(format!("https://www.kugou.com/song/#hash={hash}")),
        extra: json!({ "hash": hash }),
        score: None,
    })
}

async fn find_kugou_singer_id(client: &reqwest::Client, name: &str) -> Option<String> {
    let data = send_json_opt(
        client
            .get("https://mobilecdn.kugou.com/api/v3/search/singer")
            .timeout(ENRICH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[("keyword", name), ("format", "json")]),
    )
    .await?;
    let list = data.pointer("/data/info").and_then(Value::as_array)?;
    let matched = pick_best_match(list, name, |item| {
        item.get("singername").and_then(Value::as_str)
    })?;
    id_field(matched, &["singerid"])
}

pub async fn fetch_artist_albums(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    name: &str,
    limit: usize,
) -> Result<Vec<StreamingAlbum>, String> {
    let Some(sid) = resolve_singer_id(client, artist_id, name).await else {
        return Ok(Vec::new());
    };
    let data = send_json(
        client
            .get("https://mobilecdn.kugou.com/api/v3/singer/album")
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[
                ("singerid", sid.as_str()),
                ("page", "1"),
                ("pagesize", &limit.clamp(1, 50).to_string()),
            ]),
        "Kugou artist albums",
    )
    .await?;
    let Some(list) = data.pointer("/data/info").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    let albums = list
        .iter()
        .filter_map(|item| {
            let aid = id_field(item, &["albumid"])?;
            let album_name = str_field(item, &["albumname"])?;
            let (year, release_date) = date_year_field(item, &["publishtime"]);
            Some(StreamingAlbum {
                platform: StreamingPlatform::Kg,
                id: aid.clone(),
                name: album_name,
                artists: item
                    .get("singername")
                    .and_then(Value::as_str)
                    .map(split_artist_names)
                    .unwrap_or_default(),
                artist_ids: vec![sid.clone()],
                cover_url: normalize_kugou_img(item.get("imgurl").and_then(Value::as_str)),
                year,
                release_date,
                song_count: u32_field(item, &["songcount"]),
                duration_ms: None,
                release_type: Some("album".into()),
                record_label: None,
                description: str_field(item, &["intro"]),
                genres: Vec::new(),
                web_url: Some(album_web_url(&aid)),
            })
        })
        .take(limit)
        .collect();
    Ok(albums)
}

pub async fn fetch_artist_top_songs(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    name: &str,
    limit: usize,
) -> Result<Vec<StreamingTrack>, String> {
    if let Some(id) = resolve_singer_id(client, artist_id, name).await {
        if let Some(data) = send_json_opt(
            client
                .get("https://mobilecdn.kugou.com/api/v3/singer/song")
                .timeout(SEARCH_TIMEOUT)
                .header("User-Agent", DESKTOP_UA)
                .query(&[
                    ("singerid", id.as_str()),
                    ("sorttype", "2"),
                    ("page", "1"),
                    ("pagesize", &limit.clamp(1, 50).to_string()),
                ]),
        )
        .await
        {
            if let Some(list) = data.pointer("/data/info").and_then(Value::as_array) {
                let parsed: Vec<StreamingTrack> = list
                    .iter()
                    .filter_map(parse_kugou_simple_song)
                    .take(limit)
                    .collect();
                if !parsed.is_empty() {
                    return Ok(parsed);
                }
            }
        }
    }
    search_songs(client, name, 1, limit as u32)
        .await
        .map(|(items, _)| items)
}

pub async fn fetch_artist_detail(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    name: &str,
    limit: usize,
) -> Result<Option<ProviderArtistDetail>, String> {
    let Some(sid) = resolve_singer_id(client, artist_id, name).await else {
        return Ok(None);
    };
    let (info_opt, songs_res, albums_res) = tokio::join!(
        fetch_kugou_singer_info(client, &sid),
        fetch_artist_top_songs(client, Some(&sid), name, limit),
        fetch_artist_albums(client, Some(&sid), name, limit),
    );
    let mut detail = ProviderArtistDetail::default();
    if let Some(info) = info_opt {
        let img = normalize_kugou_img(info.get("imgurl").and_then(Value::as_str))
            .filter(|u| !is_placeholder_image_url(u));
        let resolved_name = str_field(&info, &["singername"]).unwrap_or_else(|| name.to_string());
        detail.artist = Some(StreamingArtist {
            platform: StreamingPlatform::Kg,
            id: sid.clone(),
            name: resolved_name,
            image_url: img,
            web_url: Some(format!("https://www.kugou.com/singer/info/{sid}.html")),
            source: None,
        });
        detail.description = str_field(&info, &["intro"]);
        detail.album_count = u32_field(&info, &["albumcount"]);
        detail.song_count = u32_field(&info, &["songcount"]);
    }
    if let Ok(songs) = songs_res {
        detail.hot_songs = songs;
    }
    if let Ok(albums) = albums_res {
        detail.albums = albums;
    }
    if detail.artist.is_none() && detail.hot_songs.is_empty() && detail.albums.is_empty() {
        return Ok(None);
    }
    Ok(Some(detail))
}

pub async fn fetch_album_detail_by_id(
    client: &reqwest::Client,
    album_id: &str,
    name_hint: Option<&str>,
    artist_hint: Option<&str>,
) -> Result<Option<(StreamingAlbum, Vec<StreamingTrack>)>, String> {
    let mut album = fetch_kugou_album_info(client, album_id).await;
    let mut filtered = fetch_kugou_album_songs(client, album_id, album.as_ref()).await;
    if filtered.is_empty() {
        let safe_name = safe_name_hint(album.as_ref().map(|a| a.name.as_str()).or(name_hint));
        if let Some(n) = safe_name {
            let artist = album
                .as_ref()
                .and_then(|a| a.artists.first().map(String::as_str))
                .or(artist_hint);
            let query = album_query_keyword(n, artist);
            if let Ok((tracks, _)) = search_songs(client, &query, 1, 50).await {
                filtered = filter_tracks_by_album(tracks, album_id, Some(n));
            }
        }
    }
    if album.is_none() && filtered.is_empty() {
        return Ok(None);
    }
    let mut resolved_album = album.take().unwrap_or_else(|| {
        let first = &filtered[0];
        StreamingAlbum {
            platform: StreamingPlatform::Kg,
            id: album_id.to_string(),
            name: first
                .album
                .clone()
                .or_else(|| safe_name_hint(name_hint).map(String::from))
                .unwrap_or_default(),
            artists: first.artists.clone(),
            artist_ids: first.artist_ids.clone(),
            cover_url: first.cover_url.clone(),
            year: first.year,
            release_date: first.release_date.clone(),
            song_count: Some(filtered.len() as u32),
            duration_ms: None,
            release_type: Some("album".into()),
            record_label: None,
            description: None,
            genres: first.genres.clone(),
            web_url: Some(album_web_url(album_id)),
        }
    });
    finalize_album_stats(&mut resolved_album, &filtered);
    Ok(Some((resolved_album, filtered)))
}

use super::{
    is_placeholder_image_url, millis_to_year_date, pick_best_match, pick_best_match_ranked,
    DESKTOP_UA, ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, normalize_match_text, upgrade_https};
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingPlatform, StreamingQuality, StreamingTrack,
};
use crate::streaming::song_match::{
    first_artist_hint, is_unknown_album, pick_artist_id_from_tracks, pick_best_song_candidate,
    strip_song_title_noise,
};
use serde_json::{json, Value};

const SEARCH_URL: &str = "https://music.163.com/api/cloudsearch/pc";
const ALBUM_DETAIL_URL: &str = "https://music.163.com/api/v1/album";
const ARTIST_DETAIL_URL: &str = "https://music.163.com/api/v1/artist";
const COOKIE: &str = "os=pc; appver=2.10.6; channel=netease;";
const REFERER: &str = "https://music.163.com/";

fn extract_valid_image(v: &Value, keys: &[&str], suffix: &str) -> Option<String> {
    for key in keys {
        let Some(raw) = v.get(key).and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        if is_placeholder_image_url(raw) {
            continue;
        }
        return upgrade_https(Some(format!("{raw}{suffix}")));
    }
    None
}

fn artist_candidate_names(a: &Value) -> Vec<&str> {
    let mut names = Vec::new();
    if let Some(n) = a.get("name").and_then(Value::as_str) {
        names.push(n);
    }
    if let Some(t) = a.get("trans").and_then(Value::as_str) {
        names.push(t);
    }
    if let Some(aliases) = a.get("alias").and_then(Value::as_array) {
        for al in aliases {
            if let Some(s) = al.as_str() {
                names.push(s);
            }
        }
    }
    names
}

pub fn pick_artist_candidate<'a>(artists: &'a [Value], name: &str) -> Option<&'a Value> {
    let eligible: Vec<&'a Value> = artists
        .iter()
        .filter(|a| {
            let album_size = a.get("albumSize").and_then(Value::as_u64);
            let music_size = a.get("musicSize").and_then(Value::as_u64);
            !matches!((album_size, music_size), (Some(0), None | Some(0)))
        })
        .collect();
    pick_best_match_ranked(
        &eligible,
        name,
        |a| artist_candidate_names(a),
        |a| {
            let has_img = extract_valid_image(a, &["picUrl", "img1v1Url"], "").is_some();
            let catalog = a.get("albumSize").and_then(Value::as_u64).unwrap_or(0)
                + a.get("musicSize").and_then(Value::as_u64).unwrap_or(0);
            (has_img, catalog)
        },
    )
    .copied()
}

pub fn parse_search_response(data: &Value) -> (Vec<StreamingTrack>, bool) {
    let Some(songs) = data.pointer("/result/songs").and_then(Value::as_array) else {
        return (Vec::new(), false);
    };
    let total = data
        .pointer("/result/songCount")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let items = songs.iter().filter_map(parse_song_value).collect();
    (items, total as usize > songs.len())
}

fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let id = v.get("id").and_then(Value::as_i64)?.to_string();
    let title = v.get("name").and_then(Value::as_str)?.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v.get("ar").and_then(Value::as_array) {
        for a in arr {
            let Some(name) = a.get("name").and_then(Value::as_str) else {
                continue;
            };
            artists.push(name.to_string());
            let aid = a
                .get("id")
                .and_then(Value::as_i64)
                .filter(|&n| n > 0)
                .map(|n| n.to_string())
                .unwrap_or_default();
            artist_ids.push(aid);
        }
    }
    let album_obj = v.get("al");
    let album = album_obj
        .and_then(|a| a.get("name"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let album_id = album_obj
        .and_then(|a| a.get("id"))
        .and_then(Value::as_i64)
        .filter(|&aid| aid > 0)
        .map(|aid| aid.to_string());
    let cover_url = album_obj.and_then(|a| extract_valid_image(a, &["picUrl"], "?param=300y300"));
    let duration_ms = v.get("dt").and_then(Value::as_u64);
    let track_number = v
        .get("no")
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let (year, _) = v
        .get("publishTime")
        .and_then(Value::as_i64)
        .map(millis_to_year_date)
        .unwrap_or((None, None));
    let mut qualities = Vec::new();
    if v.get("hr").is_some_and(|x| !x.is_null()) {
        qualities.push(StreamingQuality {
            label: "Hi-Res".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("sq").is_some_and(|x| !x.is_null()) {
        qualities.push(StreamingQuality {
            label: "FLAC".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("h").is_some_and(|x| !x.is_null()) {
        qualities.push(StreamingQuality {
            label: "320K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(320),
        });
    }
    let mut aliases = Vec::new();
    for key in ["tns", "alia"] {
        if let Some(arr) = v.get(key).and_then(Value::as_array) {
            for item in arr {
                let Some(s) = item.as_str().map(str::trim) else {
                    continue;
                };
                if !s.is_empty()
                    && !s.eq_ignore_ascii_case(&title)
                    && !aliases.iter().any(|a: &String| a.eq_ignore_ascii_case(s))
                {
                    aliases.push(s.to_string());
                }
            }
        }
    }
    Some(StreamingTrack {
        platform: StreamingPlatform::Wy,
        clean_title: clean_title(&title),
        title,
        aliases,
        artists,
        artist_ids,
        album,
        album_id,
        duration_ms,
        cover_url,
        year,
        track_number,
        qualities,
        page_count: None,
        web_url: Some(format!("https://music.163.com/#/song?id={id}")),
        extra: json!({ "id": id }),
        id,
        score: None,
    })
}

async fn cloudsearch(
    client: &reqwest::Client,
    keyword: &str,
    search_type: u32,
    page: u32,
    limit: u32,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    let offset = page.saturating_sub(1) * limit;
    let resp = client
        .post(SEARCH_URL)
        .timeout(timeout)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .form(&[
            ("s", keyword.to_string()),
            ("type", search_type.to_string()),
            ("offset", offset.to_string()),
            ("limit", limit.to_string()),
            ("total", "true".to_string()),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("NetEase HTTP {}", resp.status().as_u16()));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn search_songs(
    client: &reqwest::Client,
    query: &str,
    page: u32,
    limit: u32,
) -> Result<(Vec<StreamingTrack>, bool), String> {
    let data = cloudsearch(client, query, 1, page, limit, SEARCH_TIMEOUT).await?;
    Ok(parse_search_response(&data))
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
        if let Ok(data) = cloudsearch(client, &keyword, 1, 1, 8, ENRICH_TIMEOUT).await {
            let (items, _) = parse_search_response(&data);
            if let Some(track) = pick_best_song_candidate(hint, &items) {
                return Some(track.clone());
            }
        }
    }
    let data = cloudsearch(client, &clean, 1, 1, 10, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let (items, _) = parse_search_response(&data);
    pick_best_song_candidate(hint, &items).cloned()
}

pub async fn fetch_artist_by_id(client: &reqwest::Client, id: &str) -> Option<EnrichedMetadata> {
    if id.trim().is_empty() {
        return None;
    }
    let resp = client
        .get(format!("{ARTIST_DETAIL_URL}/{id}"))
        .timeout(ENRICH_TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .send()
        .await
        .ok()?;
    let detail = resp.json::<Value>().await.ok()?;
    let artist = detail.get("artist")?;
    let mut meta = EnrichedMetadata {
        image_url: extract_valid_image(artist, &["picUrl", "img1v1Url"], "?param=500y500"),
        description: artist
            .get("briefDesc")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        ..Default::default()
    };
    meta.platform_ids.insert("wy".into(), id.to_string());
    Some(meta)
}

pub async fn fetch_album_by_id(client: &reqwest::Client, id: &str) -> Option<EnrichedMetadata> {
    if id.trim().is_empty() {
        return None;
    }
    let resp = client
        .get(format!("{ALBUM_DETAIL_URL}/{id}"))
        .timeout(ENRICH_TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .send()
        .await
        .ok()?;
    let detail = resp.json::<Value>().await.ok()?;
    let album = detail.get("album")?;
    let (year, release_date) = album
        .get("publishTime")
        .and_then(Value::as_i64)
        .map(millis_to_year_date)
        .unwrap_or((None, None));
    let mut meta = EnrichedMetadata {
        image_url: extract_valid_image(album, &["picUrl"], "?param=600y600"),
        year,
        release_date,
        track_count: album
            .get("size")
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .map(|n| n as u32),
        record_label: album
            .get("company")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        description: album
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        album_name: album
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        ..Default::default()
    };
    meta.platform_ids.insert("wy".into(), id.to_string());
    if let Some(songs) = detail.get("songs").and_then(Value::as_array) {
        for song in songs {
            let Some(s_name) = song.get("name").and_then(Value::as_str) else {
                continue;
            };
            let Some(no) = song.get("no").and_then(Value::as_u64).filter(|&n| n > 0) else {
                continue;
            };
            let key = normalize_match_text(s_name);
            if !key.is_empty() {
                meta.track_numbers.entry(key).or_insert(no as u32);
            }
        }
    }
    Some(meta)
}

pub async fn enrich_artist(
    client: &reqwest::Client,
    name: &str,
    sample_songs: &[SongAnchorHint],
    needs_details: bool,
) -> Option<EnrichedMetadata> {
    let mut matched = Vec::new();
    for hint in sample_songs.iter().take(2) {
        if let Some(track) = search_and_match_song(client, hint).await {
            matched.push(track);
        }
    }
    if let Some(aid) = pick_artist_id_from_tracks(name, &matched) {
        if let Some(meta) = fetch_artist_by_id(client, &aid).await {
            return Some(meta);
        }
    }
    let data = cloudsearch(client, name, 100, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let artists = data.pointer("/result/artists")?.as_array()?;
    let artist = pick_artist_candidate(artists, name)?;
    let id = artist.get("id").and_then(Value::as_i64)?.to_string();
    let search_img = extract_valid_image(artist, &["picUrl", "img1v1Url"], "?param=500y500");
    if !needs_details {
        return search_img.map(|image_url| {
            let mut meta = EnrichedMetadata {
                image_url: Some(image_url),
                ..Default::default()
            };
            meta.platform_ids.insert("wy".into(), id);
            meta
        });
    }
    let mut meta = fetch_artist_by_id(client, &id).await.unwrap_or_default();
    if meta.image_url.is_none() {
        meta.image_url = search_img;
    }
    meta.platform_ids.entry("wy".into()).or_insert(id);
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
            if let Some(ref aid) = track.album_id {
                if !needs_details {
                    if let Some(image_url) = track.cover_url {
                        let mut meta = EnrichedMetadata {
                            image_url: Some(image_url),
                            year: track.year,
                            album_name: track.album,
                            ..Default::default()
                        };
                        meta.platform_ids.insert("wy".into(), aid.clone());
                        return Some(meta);
                    }
                }
                let mut meta = fetch_album_by_id(client, aid).await.unwrap_or_default();
                if meta.image_url.is_none() {
                    meta.image_url = track.cover_url;
                }
                if meta.year.is_none() {
                    meta.year = track.year;
                }
                if meta.album_name.is_none() {
                    meta.album_name = track.album;
                }
                meta.platform_ids
                    .entry("wy".into())
                    .or_insert_with(|| aid.clone());
                return Some(meta);
            }
        }
    }
    if is_unknown_album(album_name) {
        return None;
    }
    let picked = search_album_candidate(client, album_name, artist_name).await?;
    let id = picked.get("id").and_then(Value::as_i64)?.to_string();
    let (year, release_date) = picked
        .get("publishTime")
        .and_then(Value::as_i64)
        .map(millis_to_year_date)
        .unwrap_or((None, None));
    let search_img = extract_valid_image(&picked, &["picUrl"], "?param=600y600");
    if !needs_details {
        if let Some(image_url) = search_img {
            let mut meta = EnrichedMetadata {
                image_url: Some(image_url),
                year,
                release_date,
                track_count: picked
                    .get("size")
                    .and_then(Value::as_u64)
                    .filter(|&n| n > 0)
                    .map(|n| n as u32),
                ..Default::default()
            };
            meta.platform_ids.insert("wy".into(), id);
            return Some(meta);
        }
    }
    let mut meta = fetch_album_by_id(client, &id).await.unwrap_or_default();
    if meta.image_url.is_none() {
        meta.image_url = search_img;
    }
    if meta.year.is_none() {
        meta.year = year;
    }
    if meta.release_date.is_none() {
        meta.release_date = release_date;
    }
    if meta.track_count.is_none() {
        meta.track_count = picked
            .get("size")
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .map(|n| n as u32);
    }
    if meta.record_label.is_none() {
        meta.record_label = picked
            .get("company")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
    }
    meta.platform_ids.entry("wy".into()).or_insert(id);
    Some(meta)
}

async fn search_album_candidate(
    client: &reqwest::Client,
    album_name: &str,
    artist_name: Option<&str>,
) -> Option<Value> {
    if let Some(a) = first_artist_hint(artist_name) {
        let keyword = format!("{a} {album_name}");
        if let Ok(data) = cloudsearch(client, &keyword, 10, 1, 5, ENRICH_TIMEOUT).await {
            if let Some(albums) = data.pointer("/result/albums").and_then(Value::as_array) {
                if let Some(hit) = pick_best_match(albums, album_name, |x| {
                    x.get("name").and_then(Value::as_str)
                }) {
                    return Some(hit.clone());
                }
            }
        }
    }
    let data = cloudsearch(client, album_name, 10, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let albums = data.pointer("/result/albums")?.as_array()?;
    pick_best_match(albums, album_name, |x| {
        x.get("name").and_then(Value::as_str)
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
    meta.platform_ids.insert("wy".into(), track.id);
    Some(meta)
}

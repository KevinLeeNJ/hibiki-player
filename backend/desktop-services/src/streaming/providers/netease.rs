use super::{
    is_placeholder_image_url, millis_to_year_date, pick_best_match, pick_best_match_ranked,
    DESKTOP_UA, ENRICH_TIMEOUT, SEARCH_TIMEOUT,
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

fn parse_album_artists(v: &Value) -> (Vec<String>, Vec<String>) {
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v.get("artists").and_then(Value::as_array) {
        for a in arr {
            if let Some(name) = a.get("name").and_then(Value::as_str).map(str::trim) {
                if !name.is_empty() {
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
        }
    }
    if artists.is_empty() {
        if let Some(a) = v.get("artist") {
            if let Some(name) = a.get("name").and_then(Value::as_str).map(str::trim) {
                if !name.is_empty() {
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
        }
    }
    (artists, artist_ids)
}

fn filter_album_genre_str(raw: &str) -> Vec<String> {
    split_genre_string(raw)
        .into_iter()
        .filter(|g| !matches!(g.as_str(), "录音室版" | "专辑" | "Single" | "EP"))
        .collect()
}

fn extract_album_genres(v: &Value) -> Vec<String> {
    let sub_type = v
        .get("subType")
        .and_then(Value::as_str)
        .map(filter_album_genre_str)
        .unwrap_or_default();
    if !sub_type.is_empty() {
        return sub_type;
    }
    v.get("genre")
        .and_then(Value::as_str)
        .map(filter_album_genre_str)
        .unwrap_or_default()
}

fn map_netease_release_type(raw: Option<&str>, song_count: Option<u32>) -> Option<String> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) if t.eq_ignore_ascii_case("EP/Single") => {
            if song_count.is_some_and(|c| c <= 2) {
                Some("single".into())
            } else {
                Some("ep".into())
            }
        }
        Some(t) if t.eq_ignore_ascii_case("Single") => Some("single".into()),
        Some(t) if t.eq_ignore_ascii_case("EP") => Some("ep".into()),
        Some(t) if t.eq_ignore_ascii_case("Compilation") || t == "合集" => {
            Some("compilation".into())
        }
        Some(t) if t.eq_ignore_ascii_case("Live") || t == "现场版" => Some("live".into()),
        Some(_) => Some("album".into()),
        None => None,
    }
}

pub fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let id = v.get("id").and_then(Value::as_i64)?.to_string();
    let title = v.get("name").and_then(Value::as_str)?.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v
        .get("ar")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .or_else(|| v.get("artists").and_then(Value::as_array))
    {
        for a in arr {
            let Some(name) = a.get("name").and_then(Value::as_str).map(str::trim) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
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
    let has_album_fields = |a: &Value| {
        a.get("name")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.trim().is_empty())
            || a.get("id").and_then(Value::as_i64).is_some_and(|n| n > 0)
    };
    let album_obj = v
        .get("al")
        .filter(|a| has_album_fields(a))
        .or_else(|| v.get("album"));
    let album = album_obj
        .and_then(|a| a.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let album_id = album_obj
        .and_then(|a| a.get("id"))
        .and_then(Value::as_i64)
        .filter(|&aid| aid > 0)
        .map(|aid| aid.to_string());
    let cover_url =
        album_obj.and_then(|a| extract_valid_image(a, &["picUrl", "blurPicUrl"], "?param=300y300"));
    let duration_ms = v
        .get("dt")
        .and_then(Value::as_u64)
        .filter(|&d| d > 0)
        .or_else(|| v.get("duration").and_then(Value::as_u64).filter(|&d| d > 0));
    let track_number = v
        .get("no")
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .or_else(|| v.get("position").and_then(Value::as_u64).filter(|&n| n > 0))
        .map(|n| n as u32);
    let (year, release_date) = v
        .get("publishTime")
        .and_then(Value::as_i64)
        .filter(|&ms| ms > 0)
        .or_else(|| {
            album_obj
                .and_then(|a| a.get("publishTime"))
                .and_then(Value::as_i64)
                .filter(|&ms| ms > 0)
        })
        .map(millis_to_year_date)
        .unwrap_or((None, None));
    let mut qualities = Vec::new();
    if v.get("hr").is_some_and(|x| !x.is_null()) || v.get("hrMusic").is_some_and(|x| !x.is_null()) {
        qualities.push(StreamingQuality {
            label: "Hi-Res".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("sq").is_some_and(|x| !x.is_null()) || v.get("sqMusic").is_some_and(|x| !x.is_null()) {
        qualities.push(StreamingQuality {
            label: "FLAC".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("h").is_some_and(|x| !x.is_null()) || v.get("hMusic").is_some_and(|x| !x.is_null()) {
        qualities.push(StreamingQuality {
            label: "320K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(320),
        });
    }
    let mut aliases = Vec::new();
    for key in ["tns", "alia", "alias", "transNames"] {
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
    let genres = extract_album_genres(v);
    let description = v
        .get("description")
        .or_else(|| v.get("desc"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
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
        release_date,
        track_number,
        genres,
        description,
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
    let (artists, _) = parse_album_artists(album);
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
        genres: extract_album_genres(album),
        artists,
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
    let album_meta = match track.album_id.as_deref() {
        Some(aid) => fetch_album_by_id(client, aid).await,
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
        description: track
            .description
            .or_else(|| album_meta.as_ref().and_then(|a| a.description.clone())),
        genres: album_meta.map(|a| a.genres).unwrap_or_default(),
        ..Default::default()
    };
    meta.platform_ids.insert("wy".into(), track.id);
    Some(meta)
}

pub fn parse_album_value(v: &Value) -> Option<StreamingAlbum> {
    let id = v.get("id").and_then(Value::as_i64)?.to_string();
    let name = v.get("name").and_then(Value::as_str)?.trim().to_string();
    if name.is_empty() {
        return None;
    }
    let (artists, artist_ids) = parse_album_artists(v);
    let (year, release_date) = v
        .get("publishTime")
        .and_then(Value::as_i64)
        .map(millis_to_year_date)
        .unwrap_or((None, None));
    let song_count = v
        .get("size")
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let release_type = map_netease_release_type(v.get("type").and_then(Value::as_str), song_count);
    Some(StreamingAlbum {
        platform: StreamingPlatform::Wy,
        web_url: Some(format!("https://music.163.com/#/album?id={id}")),
        id,
        name,
        artists,
        artist_ids,
        cover_url: extract_valid_image(v, &["picUrl", "blurPicUrl"], "?param=600y600"),
        year,
        release_date,
        song_count,
        duration_ms: None,
        release_type,
        record_label: v
            .get("company")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        description: v
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        genres: extract_album_genres(v),
    })
}

pub async fn fetch_similar_songs(
    client: &reqwest::Client,
    song_id: &str,
    limit: usize,
) -> Result<Vec<StreamingTrack>, String> {
    let id = song_id.trim();
    if id.is_empty() {
        return Ok(Vec::new());
    }
    let resp = client
        .get("https://music.163.com/api/v1/discovery/simiSong")
        .timeout(SEARCH_TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("songid", id), ("offset", "0"), ("limit", "30")])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("NetEase simiSong HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let songs = data
        .get("songs")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    Ok(songs
        .iter()
        .filter_map(parse_song_value)
        .take(limit)
        .collect())
}

pub(crate) async fn find_artist_id(client: &reqwest::Client, name: &str) -> Option<String> {
    let data = cloudsearch(client, name, 100, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let artists = data.pointer("/result/artists")?.as_array()?;
    let artist = pick_artist_candidate(artists, name)?;
    artist
        .get("id")
        .and_then(Value::as_i64)
        .map(|i| i.to_string())
}

pub struct NeteaseArtistPayload {
    pub artist: StreamingArtist,
    pub description: Option<String>,
    pub album_count: Option<u32>,
    pub song_count: Option<u32>,
    pub hot_songs: Vec<StreamingTrack>,
}

pub async fn fetch_artist_detail(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    artist_name: &str,
    limit: usize,
) -> Result<Option<NeteaseArtistPayload>, String> {
    let resolved_id = match artist_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) if id.bytes().all(|b| b.is_ascii_digit()) => Some(id.to_string()),
        _ => find_artist_id(client, artist_name).await,
    };
    let Some(id) = resolved_id else {
        return Ok(None);
    };
    let resp = client
        .get(format!("{ARTIST_DETAIL_URL}/{id}"))
        .timeout(SEARCH_TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("NetEase artist HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let Some(a) = data.get("artist") else {
        return Ok(None);
    };
    let name = a
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(artist_name)
        .to_string();
    let hot_songs = data
        .get("hotSongs")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_song_value)
                .take(limit)
                .collect()
        })
        .unwrap_or_default();
    Ok(Some(NeteaseArtistPayload {
        artist: StreamingArtist {
            platform: StreamingPlatform::Wy,
            id: id.clone(),
            name,
            image_url: extract_valid_image(a, &["picUrl", "img1v1Url"], "?param=500y500"),
            web_url: Some(format!("https://music.163.com/#/artist?id={id}")),
            source: None,
        },
        description: a
            .get("briefDesc")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        album_count: a.get("albumSize").and_then(Value::as_u64).map(|n| n as u32),
        song_count: a.get("musicSize").and_then(Value::as_u64).map(|n| n as u32),
        hot_songs,
    }))
}

pub async fn fetch_artist_albums(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingAlbum>, String> {
    let resolved_id = match artist_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) if id.bytes().all(|b| b.is_ascii_digit()) => Some(id.to_string()),
        _ => find_artist_id(client, artist_name).await,
    };
    let Some(id) = resolved_id else {
        return Ok(Vec::new());
    };
    let resp = client
        .get(format!("https://music.163.com/api/artist/albums/{id}"))
        .timeout(SEARCH_TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .query(&[
            ("limit", limit.clamp(1, 50).to_string()),
            ("offset", "0".into()),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "NetEase artist albums HTTP {}",
            resp.status().as_u16()
        ));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let albums = data
        .get("hotAlbums")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_album_value)
                .take(limit)
                .collect()
        })
        .unwrap_or_default();
    Ok(albums)
}

pub async fn fetch_album_detail_by_id(
    client: &reqwest::Client,
    id: &str,
) -> Result<Option<(StreamingAlbum, Vec<StreamingTrack>)>, String> {
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let resp = client
        .get(format!("{ALBUM_DETAIL_URL}/{trimmed}"))
        .timeout(SEARCH_TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("NetEase album HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let Some(album_val) = data.get("album") else {
        return Ok(None);
    };
    let Some(mut album) = parse_album_value(album_val) else {
        return Ok(None);
    };
    let mut songs: Vec<StreamingTrack> = data
        .get("songs")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_song_value)
                .enumerate()
                .map(|(idx, mut t)| {
                    if t.album.is_none() {
                        t.album = Some(album.name.clone());
                    }
                    if t.album_id.is_none() {
                        t.album_id = Some(album.id.clone());
                    }
                    if t.cover_url.is_none() {
                        t.cover_url = album.cover_url.clone();
                    }
                    if t.year.is_none() {
                        t.year = album.year;
                    }
                    if t.release_date.is_none() {
                        t.release_date = album.release_date.clone();
                    }
                    if t.track_number.is_none() {
                        t.track_number = Some((idx + 1) as u32);
                    }
                    if t.genres.is_empty() && !album.genres.is_empty() {
                        t.genres = album.genres.clone();
                    }
                    t
                })
                .collect()
        })
        .unwrap_or_default();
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
    if album.song_count.is_none() && !songs.is_empty() {
        album.song_count = Some(songs.len() as u32);
    }
    let total_ms: u64 = songs.iter().filter_map(|s| s.duration_ms).sum();
    if total_ms > 0 {
        album.duration_ms = Some(total_ms);
    }
    Ok(Some((album, songs)))
}

pub async fn fetch_artist_top_songs(
    client: &reqwest::Client,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingTrack>, String> {
    let Some(detail) = fetch_artist_detail(client, None, artist_name, limit).await? else {
        return Ok(Vec::new());
    };
    Ok(detail.hot_songs)
}

pub async fn fetch_similar_artists(
    client: &reqwest::Client,
    artist_name: &str,
    limit: usize,
) -> Result<Vec<StreamingArtist>, String> {
    let Some(id) = find_artist_id(client, artist_name).await else {
        return Ok(Vec::new());
    };
    let resp = client
        .get("https://music.163.com/api/discovery/simiArtist")
        .timeout(SEARCH_TIMEOUT)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("artistid", id.as_str())])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "NetEase simiArtist HTTP {}",
            resp.status().as_u16()
        ));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let artists = data
        .get("artists")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    Ok(artists
        .iter()
        .filter_map(|a| {
            let aid = a.get("id").and_then(Value::as_i64)?.to_string();
            let name = a.get("name").and_then(Value::as_str)?.trim().to_string();
            if name.is_empty() {
                return None;
            }
            Some(StreamingArtist {
                platform: StreamingPlatform::Wy,
                web_url: Some(format!("https://music.163.com/#/artist?id={aid}")),
                image_url: extract_valid_image(a, &["picUrl", "img1v1Url"], "?param=300y300"),
                id: aid,
                name,
                source: None,
            })
        })
        .take(limit)
        .collect())
}

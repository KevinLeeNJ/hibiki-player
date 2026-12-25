use super::{
    backfill_album_tracks, extract_named_list, finalize_album_stats, is_placeholder_image_url,
    millis_to_year_date, pick_best_match, pick_best_match_ranked, push_unique_aliases,
    quality_flac, quality_hires, quality_mp3, search_best_song_match, send_json, send_json_opt,
    str_field, track_and_album_to_enriched, u32_field, u64_field, DESKTOP_UA, ENRICH_TIMEOUT,
    SEARCH_TIMEOUT,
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

const SEARCH_URL: &str = "https://music.163.com/api/cloudsearch/pc";
const ALBUM_DETAIL_URL: &str = "https://music.163.com/api/v1/album";
const ARTIST_DETAIL_URL: &str = "https://music.163.com/api/v1/artist";
const COOKIE: &str = "os=pc; appver=2.10.6; channel=netease;";
const REFERER: &str = "https://music.163.com/";

fn netease_get(
    client: &reqwest::Client,
    url: &str,
    timeout: std::time::Duration,
) -> reqwest::RequestBuilder {
    client
        .get(url)
        .timeout(timeout)
        .header("Cookie", COOKIE)
        .header("Referer", REFERER)
        .header("User-Agent", DESKTOP_UA)
}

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
    for key in ["name", "trans"] {
        if let Some(s) = a.get(key).and_then(Value::as_str) {
            names.push(s);
        }
    }
    if let Some(aliases) = a.get("alias").and_then(Value::as_array) {
        names.extend(aliases.iter().filter_map(Value::as_str));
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
    if let Some(arr) = v.get("artists").and_then(Value::as_array) {
        let (artists, artist_ids) = extract_named_list(arr, &["name"], &["id"]);
        if !artists.is_empty() {
            return (artists, artist_ids);
        }
    }
    if let Some(a) = v.get("artist") {
        return extract_named_list(std::slice::from_ref(a), &["name"], &["id"]);
    }
    (Vec::new(), Vec::new())
}

fn filter_album_genre_str(raw: &str) -> Vec<String> {
    split_genre_string(raw)
        .into_iter()
        .filter(|g| !matches!(g.as_str(), "录音室版" | "专辑" | "Single" | "EP"))
        .collect()
}

fn extract_album_genres(v: &Value) -> Vec<String> {
    for key in ["subType", "genre"] {
        if let Some(raw) = v.get(key).and_then(Value::as_str) {
            let filtered = filter_album_genre_str(raw);
            if !filtered.is_empty() {
                return filtered;
            }
        }
    }
    Vec::new()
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
    let title = str_field(v, &["name"])?;
    let (artists, artist_ids) = v
        .get("ar")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .or_else(|| v.get("artists").and_then(Value::as_array))
        .map(|arr| extract_named_list(arr, &["name"], &["id"]))
        .unwrap_or_default();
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
    for (keys, quality) in [
        (["hr", "hrMusic"], quality_hires()),
        (["sq", "sqMusic"], quality_flac()),
        (["h", "hMusic"], quality_mp3(320)),
    ] {
        if keys.iter().any(|k| v.get(*k).is_some_and(|x| !x.is_null())) {
            qualities.push(quality);
        }
    }
    let mut aliases = Vec::new();
    for key in ["tns", "alia", "alias", "transNames"] {
        if let Some(arr) = v.get(key).and_then(Value::as_array) {
            push_unique_aliases(
                &mut aliases,
                &title,
                arr.iter().filter_map(Value::as_str).map(String::from),
            );
        }
    }
    Some(StreamingTrack {
        platform: StreamingPlatform::Wy,
        clean_title: clean_title(&title),
        title,
        aliases,
        artists,
        artist_ids,
        album: album_obj.and_then(|a| str_field(a, &["name"])),
        album_id: album_obj
            .and_then(|a| a.get("id"))
            .and_then(Value::as_i64)
            .filter(|&aid| aid > 0)
            .map(|aid| aid.to_string()),
        duration_ms: u64_field(v, &["dt", "duration"]),
        cover_url: album_obj
            .and_then(|a| extract_valid_image(a, &["picUrl", "blurPicUrl"], "?param=300y300")),
        year,
        release_date,
        track_number: u32_field(v, &["no", "position"]),
        genres: extract_album_genres(v),
        description: str_field(v, &["description", "desc"]),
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
    send_json(
        client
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
            ]),
        "NetEase",
    )
    .await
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
    search_best_song_match(hint, |keyword, limit| async move {
        cloudsearch(client, &keyword, 1, 1, limit, ENRICH_TIMEOUT)
            .await
            .ok()
            .map(|data| parse_search_response(&data).0)
    })
    .await
}

pub async fn fetch_artist_by_id(client: &reqwest::Client, id: &str) -> Option<EnrichedMetadata> {
    if id.trim().is_empty() {
        return None;
    }
    let detail = send_json_opt(netease_get(
        client,
        &format!("{ARTIST_DETAIL_URL}/{id}"),
        ENRICH_TIMEOUT,
    ))
    .await?;
    let artist = detail.get("artist")?;
    let mut meta = EnrichedMetadata {
        image_url: extract_valid_image(artist, &["picUrl", "img1v1Url"], "?param=500y500"),
        description: str_field(artist, &["briefDesc"]),
        ..Default::default()
    };
    meta.platform_ids.insert("wy".into(), id.to_string());
    Some(meta)
}

pub async fn fetch_album_by_id(client: &reqwest::Client, id: &str) -> Option<EnrichedMetadata> {
    if id.trim().is_empty() {
        return None;
    }
    let detail = send_json_opt(netease_get(
        client,
        &format!("{ALBUM_DETAIL_URL}/{id}"),
        ENRICH_TIMEOUT,
    ))
    .await?;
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
        track_count: u32_field(album, &["size"]),
        record_label: str_field(album, &["company"]),
        description: str_field(album, &["description"]),
        genres: extract_album_genres(album),
        artists,
        album_name: str_field(album, &["name"]),
        ..Default::default()
    };
    meta.platform_ids.insert("wy".into(), id.to_string());
    if let Some(songs) = detail.get("songs").and_then(Value::as_array) {
        for song in songs {
            if let (Some(s_name), Some(no)) = (
                song.get("name").and_then(Value::as_str),
                u32_field(song, &["no"]),
            ) {
                let key = normalize_match_text(s_name);
                if !key.is_empty() {
                    meta.track_numbers.entry(key).or_insert(no);
                }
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
    let artist = pick_artist_candidate(data.pointer("/result/artists")?.as_array()?, name)?;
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
    meta.image_url = meta.image_url.or(search_img);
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
                meta.image_url = meta.image_url.or(track.cover_url);
                meta.year = meta.year.or(track.year);
                meta.album_name = meta.album_name.or(track.album);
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
    let size = u32_field(&picked, &["size"]);
    if !needs_details {
        if let Some(image_url) = search_img {
            let mut meta = EnrichedMetadata {
                image_url: Some(image_url),
                year,
                release_date,
                track_count: size,
                ..Default::default()
            };
            meta.platform_ids.insert("wy".into(), id);
            return Some(meta);
        }
    }
    let mut meta = fetch_album_by_id(client, &id).await.unwrap_or_default();
    meta.image_url = meta.image_url.or(search_img);
    meta.year = meta.year.or(year);
    meta.release_date = meta.release_date.or(release_date);
    meta.track_count = meta.track_count.or(size);
    meta.record_label = meta
        .record_label
        .or_else(|| str_field(&picked, &["company"]));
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
    Some(track_and_album_to_enriched(
        "wy",
        track,
        album_meta.as_ref(),
    ))
}

pub fn parse_album_value(v: &Value) -> Option<StreamingAlbum> {
    let id = v.get("id").and_then(Value::as_i64)?.to_string();
    let name = str_field(v, &["name"])?;
    let (artists, artist_ids) = parse_album_artists(v);
    let (year, release_date) = v
        .get("publishTime")
        .and_then(Value::as_i64)
        .map(millis_to_year_date)
        .unwrap_or((None, None));
    let song_count = u32_field(v, &["size"]);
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
        record_label: str_field(v, &["company"]),
        description: str_field(v, &["description"]),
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
    let data = send_json(
        netease_get(
            client,
            "https://music.163.com/api/v1/discovery/simiSong",
            SEARCH_TIMEOUT,
        )
        .query(&[("songid", id), ("offset", "0"), ("limit", "30")]),
        "NetEase simiSong",
    )
    .await?;
    Ok(data
        .get("songs")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_song_value)
                .take(limit)
                .collect()
        })
        .unwrap_or_default())
}

pub(crate) async fn find_artist_id(client: &reqwest::Client, name: &str) -> Option<String> {
    let data = cloudsearch(client, name, 100, 1, 5, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let artist = pick_artist_candidate(data.pointer("/result/artists")?.as_array()?, name)?;
    artist
        .get("id")
        .and_then(Value::as_i64)
        .map(|i| i.to_string())
}

async fn resolve_artist_id(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    artist_name: &str,
) -> Option<String> {
    match artist_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) if id.bytes().all(|b| b.is_ascii_digit()) => Some(id.to_string()),
        _ => find_artist_id(client, artist_name).await,
    }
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
    let Some(id) = resolve_artist_id(client, artist_id, artist_name).await else {
        return Ok(None);
    };
    let data = send_json(
        netease_get(client, &format!("{ARTIST_DETAIL_URL}/{id}"), SEARCH_TIMEOUT),
        "NetEase artist",
    )
    .await?;
    let Some(a) = data.get("artist") else {
        return Ok(None);
    };
    let name = str_field(a, &["name"]).unwrap_or_else(|| artist_name.to_string());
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
        description: str_field(a, &["briefDesc"]),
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
    let Some(id) = resolve_artist_id(client, artist_id, artist_name).await else {
        return Ok(Vec::new());
    };
    let data = send_json(
        netease_get(
            client,
            &format!("https://music.163.com/api/artist/albums/{id}"),
            SEARCH_TIMEOUT,
        )
        .query(&[
            ("limit", limit.clamp(1, 50).to_string()),
            ("offset", "0".into()),
        ]),
        "NetEase artist albums",
    )
    .await?;
    Ok(data
        .get("hotAlbums")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(parse_album_value)
                .take(limit)
                .collect()
        })
        .unwrap_or_default())
}

pub async fn fetch_album_detail_by_id(
    client: &reqwest::Client,
    id: &str,
) -> Result<Option<(StreamingAlbum, Vec<StreamingTrack>)>, String> {
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let data = send_json(
        netease_get(
            client,
            &format!("{ALBUM_DETAIL_URL}/{trimmed}"),
            SEARCH_TIMEOUT,
        ),
        "NetEase album",
    )
    .await?;
    let Some(mut album) = data.get("album").and_then(parse_album_value) else {
        return Ok(None);
    };
    let mut songs: Vec<StreamingTrack> = data
        .get("songs")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song_value).collect())
        .unwrap_or_default();
    backfill_album_tracks(&mut songs, &album, true);
    finalize_album_stats(&mut album, &songs);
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
    let data = send_json(
        netease_get(
            client,
            "https://music.163.com/api/discovery/simiArtist",
            SEARCH_TIMEOUT,
        )
        .query(&[("artistid", id.as_str())]),
        "NetEase simiArtist",
    )
    .await?;
    Ok(data
        .get("artists")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|a| {
                    let aid = a.get("id").and_then(Value::as_i64)?.to_string();
                    let name = str_field(a, &["name"])?;
                    Some(StreamingArtist {
                        platform: StreamingPlatform::Wy,
                        web_url: Some(format!("https://music.163.com/#/artist?id={aid}")),
                        image_url: extract_valid_image(
                            a,
                            &["picUrl", "img1v1Url"],
                            "?param=300y300",
                        ),
                        id: aid,
                        name,
                        source: None,
                    })
                })
                .take(limit)
                .collect()
        })
        .unwrap_or_default())
}

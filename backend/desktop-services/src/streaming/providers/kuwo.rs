use super::{
    album_query_keyword, build_album_from_meta_or_tracks, date_year_field, extract_year,
    filter_tracks_by_album, filter_tracks_by_artist, id_field, is_placeholder_image_url,
    meta_to_artist_detail, pick_best_match, quality_flac, quality_mp3, safe_name_hint,
    search_best_song_match, split_simple_artists, str_field, str_field_decoded,
    track_to_enriched_meta, u32_field, u64_field, ProviderArtistDetail, DESKTOP_UA, ENRICH_TIMEOUT,
    SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, decode_html_entities, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingPlatform, StreamingQuality,
    StreamingTrack,
};
use crate::streaming::song_match::is_unknown_album;
use serde_json::{json, Value};

const SEARCH_URL: &str = "https://search.kuwo.cn/r.s";

fn parse_kuwo_qualities(v: &Value) -> Vec<StreamingQuality> {
    let info = v
        .get("N_MINFO")
        .or_else(|| v.get("MINFO"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let mut out = Vec::new();
    if info.contains("format:flac") {
        out.push(quality_flac());
    }
    if info.contains("bitrate:320") {
        out.push(quality_mp3(320));
    } else if info.contains("bitrate:128") {
        out.push(quality_mp3(128));
    }
    out
}

fn normalize_kuwo_cover(raw: Option<&str>) -> Option<String> {
    upgrade_https(raw.map(str::trim).filter(|s| !s.is_empty()).map(|p| {
        if p.starts_with("http") {
            p.to_string()
        } else {
            format!("https://img1.kuwo.cn/star/albumcover/{p}")
        }
    }))
}

fn split_kuwo_artists(raw: &str) -> Vec<String> {
    split_simple_artists(&decode_html_entities(raw).replace('/', "&"))
}

fn parse_kuwo_json(text: &str) -> Result<Value, String> {
    // Kuwo occasionally returns single-quoted pseudo-JSON.
    serde_json::from_str::<Value>(text)
        .or_else(|_| serde_json::from_str::<Value>(&text.replace('\'', "\"")))
        .map_err(|e| e.to_string())
}

pub fn parse_search_response(data: &Value) -> (Vec<StreamingTrack>, bool) {
    let Some(list) = data.get("abslist").and_then(Value::as_array) else {
        return (Vec::new(), false);
    };
    let total = u64_field(data, &["TOTAL"]).unwrap_or(0) as usize;
    let items: Vec<StreamingTrack> = list.iter().filter_map(parse_song_value).collect();
    (items, total > list.len())
}

pub fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let rid = v
        .get("MUSICRID")
        .and_then(Value::as_str)
        .map(|s| s.strip_prefix("MUSIC_").unwrap_or(s))?
        .to_string();
    let title = str_field_decoded(v, &["SONGNAME", "NAME"])?;
    let (year, release_date) = date_year_field(v, &["RELEASEDATE"]);
    let genres = str_field(v, &["GENRE", "genre", "TAG"])
        .map(|s| split_genre_string(&s))
        .unwrap_or_default();
    Some(StreamingTrack {
        platform: StreamingPlatform::Kw,
        clean_title: clean_title(&title),
        title,
        aliases: Vec::new(),
        artists: v
            .get("ARTIST")
            .and_then(Value::as_str)
            .map(split_kuwo_artists)
            .unwrap_or_default(),
        artist_ids: Vec::new(),
        album: str_field_decoded(v, &["ALBUM"]),
        album_id: id_field(v, &["ALBUMID"]),
        duration_ms: u64_field(v, &["DURATION"]).map(|secs| secs * 1000),
        cover_url: normalize_kuwo_cover(
            v.get("hts_MVPIC")
                .or_else(|| v.get("web_albumpic_short"))
                .and_then(Value::as_str),
        ),
        year,
        release_date,
        track_number: u32_field(v, &["TRACK", "INDEX"]),
        genres,
        description: None,
        qualities: parse_kuwo_qualities(v),
        page_count: None,
        web_url: Some(format!("https://www.kuwo.cn/play_detail/{rid}")),
        extra: json!({ "rid": rid }),
        id: rid,
        score: None,
    })
}

async fn kuwo_search(
    client: &reqwest::Client,
    keyword: &str,
    ft: &str,
    page: u32,
    limit: u32,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    let pn = page.saturating_sub(1);
    let resp = client
        .get(SEARCH_URL)
        .timeout(timeout)
        .header("User-Agent", DESKTOP_UA)
        .query(&[
            ("all", keyword),
            ("ft", ft),
            ("itemset", "web_2013"),
            ("client", "kt"),
            ("pn", &pn.to_string()),
            ("rn", &limit.to_string()),
            ("rformat", "json"),
            ("encoding", "utf8"),
            ("show_copyright_off", "1"),
            ("vipver", "1"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Kuwo HTTP {}", resp.status().as_u16()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    parse_kuwo_json(&text)
}

pub async fn search_songs(
    client: &reqwest::Client,
    query: &str,
    page: u32,
    limit: u32,
) -> Result<(Vec<StreamingTrack>, bool), String> {
    let data = kuwo_search(client, query, "music", page, limit, SEARCH_TIMEOUT).await?;
    Ok(parse_search_response(&data))
}

pub async fn enrich_artist(client: &reqwest::Client, name: &str) -> Option<EnrichedMetadata> {
    let data = kuwo_search(client, name, "artist", 1, 3, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let artists = data.get("abslist")?.as_array()?;
    let artist = pick_best_match(artists, name, |a| {
        a.get("ARTIST")
            .or_else(|| a.get("NAME"))
            .and_then(Value::as_str)
    })?;
    let pic = artist
        .get("hts_PICPATH")
        .or_else(|| artist.get("PICPATH"))
        .and_then(Value::as_str)
        .filter(|u| !is_placeholder_image_url(u))
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(pic),
        description: str_field_decoded(artist, &["INFO", "info", "DES"]),
        ..Default::default()
    };
    if let Some(id) = artist.get("ARTISTID").and_then(Value::as_str) {
        meta.platform_ids.insert("kw".into(), id.to_string());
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
    let data = kuwo_search(client, &keyword, "album", 1, 3, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let albums = data.get("abslist")?.as_array()?;
    let album = pick_best_match(albums, album_name, |a| {
        a.get("name")
            .or_else(|| a.get("NAME"))
            .and_then(Value::as_str)
    })?;
    let pub_date = str_field(album, &["pub"]);
    let mut meta = EnrichedMetadata {
        image_url: normalize_kuwo_cover(
            album
                .get("hts_img")
                .or_else(|| album.get("pic"))
                .and_then(Value::as_str),
        ),
        year: pub_date.as_deref().and_then(extract_year),
        release_date: pub_date,
        album_name: str_field_decoded(album, &["name", "NAME"]),
        artists: album
            .get("artist")
            .or_else(|| album.get("ARTIST"))
            .and_then(Value::as_str)
            .map(split_kuwo_artists)
            .unwrap_or_default(),
        track_count: u32_field(album, &["songnum", "SONGNUM"]),
        genres: str_field(album, &["genre", "GENRE"])
            .map(|s| split_genre_string(&s))
            .unwrap_or_default(),
        description: album
            .get("info")
            .and_then(Value::as_str)
            .map(decode_html_entities)
            .filter(|s| !s.trim().is_empty()),
        ..Default::default()
    };
    if let Some(id) = album.get("albumid").and_then(Value::as_str) {
        meta.platform_ids.insert("kw".into(), id.to_string());
    }
    Some(meta)
}

pub async fn enrich_song(
    client: &reqwest::Client,
    hint: &SongAnchorHint,
) -> Option<EnrichedMetadata> {
    let track = search_best_song_match(hint, |keyword, limit| async move {
        search_songs(client, &keyword, 1, limit)
            .await
            .ok()
            .map(|(items, _)| items)
    })
    .await?;
    Some(track_to_enriched_meta("kw", track))
}

async fn fetch_kuwo_album_info(
    client: &reqwest::Client,
    album_id: &str,
) -> Option<(StreamingAlbum, Vec<StreamingTrack>)> {
    let trimmed = album_id.trim();
    if trimmed.is_empty() || !trimmed.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let resp = client
        .get(SEARCH_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[
            ("stype", "albuminfo"),
            ("albumid", trimmed),
            ("encoding", "utf8"),
            ("rformat", "json"),
            ("mobi", "1"),
        ])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data: Value = serde_json::from_str(&resp.text().await.ok()?.replace('\'', "\"")).ok()?;
    let name = str_field_decoded(&data, &["name", "album"])?;
    let artists = data
        .get("artist")
        .and_then(Value::as_str)
        .map(split_kuwo_artists)
        .unwrap_or_default();
    let cover_url = data
        .get("pic")
        .or_else(|| data.get("img"))
        .and_then(Value::as_str)
        .and_then(|u| upgrade_https(Some(u.to_string())))
        .filter(|u| !is_placeholder_image_url(u));
    let (year, release_date) = date_year_field(&data, &["pub"]);
    let genres = str_field(&data, &["tag", "genre"])
        .map(|s| split_genre_string(&s))
        .unwrap_or_default();
    let songs: Vec<StreamingTrack> = data
        .get("musiclist")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .enumerate()
                .filter_map(|(idx, item)| {
                    let id = item
                        .get("id")
                        .or_else(|| item.get("MUSICRID"))
                        .and_then(Value::as_str)
                        .map(|s| s.strip_prefix("MUSIC_").unwrap_or(s).to_string())?;
                    let title = str_field_decoded(item, &["name", "SONGNAME"])?;
                    let track_artists = item
                        .get("artist")
                        .or_else(|| item.get("ARTIST"))
                        .and_then(Value::as_str)
                        .map(split_kuwo_artists)
                        .unwrap_or_else(|| artists.clone());
                    Some(StreamingTrack {
                        platform: StreamingPlatform::Kw,
                        id: id.clone(),
                        clean_title: clean_title(&title),
                        title,
                        aliases: Vec::new(),
                        artists: track_artists,
                        artist_ids: Vec::new(),
                        album: Some(name.clone()),
                        album_id: Some(trimmed.to_string()),
                        duration_ms: u64_field(item, &["duration", "DURATION"]).map(|d| d * 1000),
                        cover_url: cover_url.clone(),
                        year,
                        release_date: release_date.clone(),
                        track_number: Some((idx + 1) as u32),
                        genres: genres.clone(),
                        description: None,
                        qualities: parse_kuwo_qualities(item),
                        page_count: None,
                        web_url: Some(format!("https://www.kuwo.cn/play_detail/{id}")),
                        extra: json!({ "rid": id }),
                        score: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let total_ms: u64 = songs.iter().filter_map(|s| s.duration_ms).sum();
    let album = StreamingAlbum {
        platform: StreamingPlatform::Kw,
        id: trimmed.to_string(),
        name,
        artists,
        artist_ids: Vec::new(),
        cover_url,
        year,
        release_date,
        song_count: (!songs.is_empty()).then_some(songs.len() as u32),
        duration_ms: (total_ms > 0).then_some(total_ms),
        release_type: Some("album".into()),
        record_label: str_field(&data, &["company"]),
        description: str_field_decoded(&data, &["info"]),
        genres,
        web_url: Some(format!("https://www.kuwo.cn/album_detail/{trimmed}")),
    };
    Some((album, songs))
}

pub async fn fetch_artist_detail(
    client: &reqwest::Client,
    _artist_id: Option<&str>,
    name: &str,
    limit: usize,
) -> Result<Option<ProviderArtistDetail>, String> {
    let (meta, songs_res) = tokio::join!(
        enrich_artist(client, name),
        search_songs(client, name, 1, limit as u32),
    );
    let hot_songs = songs_res
        .map(|(items, _)| filter_tracks_by_artist(items, name, limit))
        .unwrap_or_default();
    if meta.is_none() && hot_songs.is_empty() {
        return Ok(None);
    }
    Ok(Some(meta_to_artist_detail(
        StreamingPlatform::Kw,
        "kw",
        name,
        meta.unwrap_or_default(),
        hot_songs,
    )))
}

pub async fn fetch_album_detail_by_id(
    client: &reqwest::Client,
    album_id: &str,
    name_hint: Option<&str>,
    artist_hint: Option<&str>,
) -> Result<Option<(StreamingAlbum, Vec<StreamingTrack>)>, String> {
    if let Some((album, songs)) = fetch_kuwo_album_info(client, album_id).await {
        if !songs.is_empty() || !album.name.is_empty() {
            return Ok(Some((album, songs)));
        }
    }
    let Some(safe_name) = safe_name_hint(name_hint) else {
        return Ok(None);
    };
    let query = album_query_keyword(safe_name, artist_hint);
    let meta = enrich_album(client, safe_name, artist_hint).await;
    let (tracks, _) = search_songs(client, &query, 1, 50).await?;
    let filtered = filter_tracks_by_album(tracks, album_id, Some(safe_name));
    if meta.is_none() && filtered.is_empty() {
        return Ok(None);
    }
    let mut album = build_album_from_meta_or_tracks(
        StreamingPlatform::Kw,
        album_id,
        meta.unwrap_or_default(),
        &filtered,
        Some(safe_name),
        Some(format!("https://www.kuwo.cn/album_detail/{album_id}")),
    );
    album.artist_ids.clear();
    Ok(Some((album, filtered)))
}

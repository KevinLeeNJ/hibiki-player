use super::{extract_year, is_bare_numeric_id, ProviderArtistDetail};
use crate::streaming::clean::decode_html_entities;
use crate::streaming::model::{
    EnrichedMetadata, StreamingAlbum, StreamingArtist, StreamingPlatform, StreamingQuality,
    StreamingTrack,
};
use serde_json::Value;

pub(in crate::streaming) fn str_field(v: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        v.get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    })
}

pub(in crate::streaming) fn str_field_decoded(v: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        v.get(*key)
            .and_then(Value::as_str)
            .map(|s| decode_html_entities(s).trim().to_string())
            .filter(|s| !s.is_empty())
    })
}

pub(in crate::streaming) fn id_field(v: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        let raw = v.get(*key)?;
        raw.as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "0")
            .map(String::from)
            .or_else(|| raw.as_i64().filter(|&n| n > 0).map(|n| n.to_string()))
    })
}

pub(in crate::streaming) fn u64_field(v: &Value, keys: &[&str]) -> Option<u64> {
    keys.iter().find_map(|key| {
        let raw = v.get(*key)?;
        raw.as_u64()
            .or_else(|| raw.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
            .filter(|&n| n > 0)
    })
}

pub(in crate::streaming) fn u32_field(v: &Value, keys: &[&str]) -> Option<u32> {
    u64_field(v, keys).map(|n| n as u32)
}

pub(in crate::streaming) fn date_year_field(
    v: &Value,
    keys: &[&str],
) -> (Option<i32>, Option<String>) {
    let release_date = keys.iter().find_map(|key| {
        v.get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| s.len() >= 4)
            .map(String::from)
    });
    let year = release_date.as_deref().and_then(extract_year);
    (year, release_date)
}

pub(in crate::streaming) fn extract_named_list(
    arr: &[Value],
    name_keys: &[&str],
    id_keys: &[&str],
) -> (Vec<String>, Vec<String>) {
    let mut names = Vec::new();
    let mut ids = Vec::new();
    for item in arr {
        let Some(name) = str_field(item, name_keys) else {
            continue;
        };
        names.push(name);
        ids.push(id_field(item, id_keys).unwrap_or_default());
    }
    (names, ids)
}

pub(in crate::streaming) fn push_unique_aliases(
    out: &mut Vec<String>,
    title: &str,
    candidates: impl IntoIterator<Item = String>,
) {
    for raw in candidates {
        let trimmed = raw.trim();
        if !trimmed.is_empty()
            && !trimmed.eq_ignore_ascii_case(title)
            && !out.iter().any(|a| a.eq_ignore_ascii_case(trimmed))
        {
            out.push(trimmed.to_string());
        }
    }
}

pub(in crate::streaming) fn split_simple_artists(raw: &str) -> Vec<String> {
    raw.split(['&', '、', ',', '，'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect()
}

pub(in crate::streaming) fn quality_hires() -> StreamingQuality {
    StreamingQuality {
        label: "Hi-Res".into(),
        format: Some("flac".into()),
        bitrate_kbps: None,
    }
}

pub(in crate::streaming) fn quality_flac() -> StreamingQuality {
    StreamingQuality {
        label: "FLAC".into(),
        format: Some("flac".into()),
        bitrate_kbps: None,
    }
}

pub(in crate::streaming) fn quality_mp3(bitrate_kbps: u32) -> StreamingQuality {
    StreamingQuality {
        label: format!("{bitrate_kbps}K"),
        format: Some("mp3".into()),
        bitrate_kbps: Some(bitrate_kbps),
    }
}

pub(in crate::streaming) fn parse_mmss_duration_ms(raw: &str) -> Option<u64> {
    let mut total = 0u64;
    for part in raw.trim().split(':') {
        let n: u64 = part.trim().parse().ok()?;
        total = total * 60 + n;
    }
    (total > 0).then_some(total * 1000)
}

pub(in crate::streaming) fn safe_name_hint(name_hint: Option<&str>) -> Option<&str> {
    name_hint
        .map(str::trim)
        .filter(|s| !s.is_empty() && !is_bare_numeric_id(s))
}

pub(in crate::streaming) fn album_query_keyword(
    album_name: &str,
    artist_name: Option<&str>,
) -> String {
    match artist_name.filter(|s| !s.trim().is_empty()) {
        Some(a) => format!("{a} {album_name}"),
        None => album_name.to_string(),
    }
}

pub(in crate::streaming) fn filter_tracks_by_artist(
    items: Vec<StreamingTrack>,
    artist_name: &str,
    limit: usize,
) -> Vec<StreamingTrack> {
    let target = artist_name.trim().to_ascii_lowercase();
    items
        .into_iter()
        .filter(|t| {
            t.artists
                .iter()
                .any(|a| a.trim().to_ascii_lowercase().contains(&target))
        })
        .take(limit)
        .collect()
}

pub(in crate::streaming) fn filter_tracks_by_album(
    tracks: Vec<StreamingTrack>,
    album_id: &str,
    safe_name: Option<&str>,
) -> Vec<StreamingTrack> {
    tracks
        .into_iter()
        .filter(|t| {
            t.album_id.as_deref() == Some(album_id)
                || safe_name.is_some_and(|n| {
                    t.album
                        .as_deref()
                        .is_some_and(|ta| ta.eq_ignore_ascii_case(n))
                })
        })
        .collect()
}

pub(in crate::streaming) fn backfill_album_tracks(
    songs: &mut [StreamingTrack],
    album: &StreamingAlbum,
    normalize_all_one: bool,
) {
    for (idx, t) in songs.iter_mut().enumerate() {
        if t.album.is_none() && !album.name.is_empty() {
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
    }
    if normalize_all_one
        && songs.len() > 1
        && songs
            .iter()
            .all(|s| s.track_number.is_none() || s.track_number == Some(1))
    {
        for (idx, s) in songs.iter_mut().enumerate() {
            s.track_number = Some((idx + 1) as u32);
        }
    }
}

pub(in crate::streaming) fn finalize_album_stats(
    album: &mut StreamingAlbum,
    songs: &[StreamingTrack],
) {
    if album.song_count.is_none() && !songs.is_empty() {
        album.song_count = Some(songs.len() as u32);
    }
    let total_ms: u64 = songs.iter().filter_map(|s| s.duration_ms).sum();
    if album.duration_ms.is_none() && total_ms > 0 {
        album.duration_ms = Some(total_ms);
    }
}

pub(in crate::streaming) fn track_and_album_to_enriched(
    platform_code: &str,
    track: StreamingTrack,
    album_meta: Option<&EnrichedMetadata>,
) -> EnrichedMetadata {
    let mut meta = EnrichedMetadata {
        image_url: track.cover_url,
        year: track.year,
        release_date: track
            .release_date
            .or_else(|| album_meta.and_then(|a| a.release_date.clone())),
        track_number: track.track_number,
        artists: track.artists,
        album_name: track.album,
        description: track
            .description
            .or_else(|| album_meta.and_then(|a| a.description.clone())),
        genres: album_meta.map(|a| a.genres.clone()).unwrap_or_default(),
        ..Default::default()
    };
    meta.platform_ids.insert(platform_code.into(), track.id);
    meta
}

pub(in crate::streaming) fn build_album_from_meta_or_tracks(
    platform: StreamingPlatform,
    album_id: &str,
    meta: EnrichedMetadata,
    tracks: &[StreamingTrack],
    name_hint: Option<&str>,
    web_url: Option<String>,
) -> StreamingAlbum {
    let first = tracks.first();
    let total_ms: u64 = tracks.iter().filter_map(|t| t.duration_ms).sum();
    StreamingAlbum {
        platform,
        id: album_id.to_string(),
        name: meta
            .album_name
            .or_else(|| first.and_then(|t| t.album.clone()))
            .or_else(|| name_hint.map(String::from))
            .unwrap_or_default(),
        artists: if !meta.artists.is_empty() {
            meta.artists
        } else {
            first.map(|t| t.artists.clone()).unwrap_or_default()
        },
        artist_ids: first.map(|t| t.artist_ids.clone()).unwrap_or_default(),
        cover_url: meta
            .image_url
            .or_else(|| first.and_then(|t| t.cover_url.clone())),
        year: meta.year.or_else(|| first.and_then(|t| t.year)),
        release_date: meta
            .release_date
            .or_else(|| first.and_then(|t| t.release_date.clone())),
        song_count: meta
            .track_count
            .or_else(|| (!tracks.is_empty()).then_some(tracks.len() as u32)),
        duration_ms: (total_ms > 0).then_some(total_ms),
        release_type: Some("album".into()),
        record_label: meta.record_label,
        description: meta.description,
        genres: if !meta.genres.is_empty() {
            meta.genres
        } else {
            first.map(|t| t.genres.clone()).unwrap_or_default()
        },
        web_url,
    }
}

pub(in crate::streaming) fn meta_to_artist_detail(
    platform: StreamingPlatform,
    platform_code: &str,
    name: &str,
    meta: EnrichedMetadata,
    hot_songs: Vec<StreamingTrack>,
) -> ProviderArtistDetail {
    let id = meta
        .platform_ids
        .get(platform_code)
        .cloned()
        .unwrap_or_else(|| format!("name:{name}"));
    ProviderArtistDetail {
        artist: Some(StreamingArtist {
            platform,
            id,
            name: name.to_string(),
            image_url: meta.image_url,
            web_url: None,
            source: None,
        }),
        description: meta.description,
        genres: meta.genres,
        album_count: None,
        song_count: (!hot_songs.is_empty()).then_some(hot_songs.len() as u32),
        hot_songs,
        albums: Vec::new(),
    }
}

pub(in crate::streaming) fn empty_album(
    platform: StreamingPlatform,
    id: String,
    name: Option<&str>,
    artist: Option<&str>,
) -> StreamingAlbum {
    StreamingAlbum {
        platform,
        id,
        name: name.unwrap_or_default().to_string(),
        artists: artist.map(|a| vec![a.to_string()]).unwrap_or_default(),
        artist_ids: Vec::new(),
        cover_url: None,
        year: None,
        release_date: None,
        song_count: None,
        duration_ms: None,
        release_type: Some("album".into()),
        record_label: None,
        description: None,
        genres: Vec::new(),
        web_url: None,
    }
}

pub(in crate::streaming) async fn send_json(
    req: reqwest::RequestBuilder,
    label: &str,
) -> Result<Value, String> {
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("{label} HTTP {}", resp.status().as_u16()));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub(in crate::streaming) async fn send_json_opt(req: reqwest::RequestBuilder) -> Option<Value> {
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json::<Value>().await.ok()
}

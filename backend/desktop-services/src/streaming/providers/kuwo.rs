use super::{
    extract_year, is_placeholder_image_url, pick_best_match, DESKTOP_UA, ENRICH_TIMEOUT,
    SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, decode_html_entities, upgrade_https};
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingPlatform, StreamingQuality, StreamingTrack,
};
use crate::streaming::song_match::{
    first_artist_hint, is_unknown_album, pick_best_song_candidate, strip_song_title_noise,
};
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
        out.push(StreamingQuality {
            label: "FLAC".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if info.contains("bitrate:320") {
        out.push(StreamingQuality {
            label: "320K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(320),
        });
    } else if info.contains("bitrate:128") {
        out.push(StreamingQuality {
            label: "128K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(128),
        });
    }
    out
}

pub fn parse_search_response(data: &Value) -> (Vec<StreamingTrack>, bool) {
    let Some(list) = data.get("abslist").and_then(Value::as_array) else {
        return (Vec::new(), false);
    };
    let total = data
        .get("TOTAL")
        .and_then(Value::as_str)
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    let items: Vec<StreamingTrack> = list.iter().filter_map(parse_song_value).collect();
    (items, total > list.len())
}

fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let rid = v
        .get("MUSICRID")
        .and_then(Value::as_str)
        .map(|s| s.strip_prefix("MUSIC_").unwrap_or(s))?
        .to_string();
    let raw_title = v
        .get("SONGNAME")
        .or_else(|| v.get("NAME"))
        .and_then(Value::as_str)?;
    let title = decode_html_entities(raw_title).trim().to_string();
    if title.is_empty() {
        return None;
    }
    let artist_str = v
        .get("ARTIST")
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .unwrap_or_default();
    let artists: Vec<String> = artist_str
        .split('&')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let album = v
        .get("ALBUM")
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .filter(|s| !s.trim().is_empty());
    let album_id = v
        .get("ALBUMID")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && *s != "0")
        .map(String::from);
    let duration_ms = v
        .get("DURATION")
        .and_then(Value::as_str)
        .and_then(|s| s.parse::<u64>().ok())
        .map(|secs| secs * 1000);
    let cover_url = upgrade_https(
        v.get("hts_MVPIC")
            .or_else(|| v.get("web_albumpic_short"))
            .and_then(Value::as_str)
            .map(|p| {
                if p.starts_with("http") {
                    p.to_string()
                } else {
                    format!("https://img1.kuwo.cn/star/albumcover/{p}")
                }
            }),
    );
    let year = v
        .get("RELEASEDATE")
        .and_then(Value::as_str)
        .and_then(extract_year);
    Some(StreamingTrack {
        platform: StreamingPlatform::Kw,
        clean_title: clean_title(&title),
        title,
        aliases: Vec::new(),
        artists,
        artist_ids: Vec::new(),
        album,
        album_id,
        duration_ms,
        cover_url,
        year,
        track_number: None,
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
            ("all", keyword.to_string()),
            ("ft", ft.to_string()),
            ("itemset", "web_2013".into()),
            ("client", "kt".into()),
            ("pn", pn.to_string()),
            ("rn", limit.to_string()),
            ("rformat", "json".into()),
            ("encoding", "utf8".into()),
            ("show_copyright_off", "1".into()),
            ("vipver", "1".into()),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Kuwo HTTP {}", resp.status().as_u16()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    // Kuwo occasionally returns single-quoted pseudo-JSON.
    serde_json::from_str::<Value>(&text)
        .or_else(|_| serde_json::from_str::<Value>(&text.replace('\'', "\"")))
        .map_err(|e| e.to_string())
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
    let id = artist
        .get("ARTISTID")
        .and_then(Value::as_str)
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(pic),
        ..Default::default()
    };
    if let Some(id) = id {
        meta.platform_ids.insert("kw".into(), id);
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
    let keyword = match artist_name.filter(|s| !s.trim().is_empty()) {
        Some(a) => format!("{a} {album_name}"),
        None => album_name.to_string(),
    };
    let data = kuwo_search(client, &keyword, "album", 1, 3, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let albums = data.get("abslist")?.as_array()?;
    let album = pick_best_match(albums, album_name, |a| {
        a.get("name")
            .or_else(|| a.get("NAME"))
            .and_then(Value::as_str)
    })?;
    let pic = album
        .get("hts_img")
        .or_else(|| album.get("pic"))
        .and_then(Value::as_str)
        .map(|p| {
            if p.starts_with("http") {
                p.to_string()
            } else {
                format!("https://img1.kuwo.cn/star/albumcover/{p}")
            }
        });
    let pub_date = album
        .get("pub")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(pic),
        year: pub_date.as_deref().and_then(extract_year),
        release_date: pub_date,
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
    let clean = strip_song_title_noise(&hint.title);
    if clean.is_empty() {
        return None;
    }
    let mut picked = None;
    if let Some(a) = first_artist_hint(hint.artist.as_deref()) {
        let keyword = format!("{clean} {a}");
        if let Ok((items, _)) = search_songs(client, &keyword, 1, 8).await {
            picked = pick_best_song_candidate(hint, &items).cloned();
        }
    }
    if picked.is_none() {
        let (items, _) = search_songs(client, &clean, 1, 10).await.ok()?;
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
    meta.platform_ids.insert("kw".into(), track.id);
    Some(meta)
}

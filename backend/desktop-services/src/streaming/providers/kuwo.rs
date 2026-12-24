use super::{
    extract_year, is_bare_numeric_id, is_placeholder_image_url, pick_best_match,
    search_best_song_match, track_to_enriched_meta, ProviderArtistDetail, DESKTOP_UA,
    ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, decode_html_entities, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingArtist, StreamingPlatform,
    StreamingQuality, StreamingTrack,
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

fn split_kuwo_artists(raw: &str) -> Vec<String> {
    decode_html_entities(raw)
        .split(['&', '、', ',', '，', '/'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect()
}

pub fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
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
    let artists = v
        .get("ARTIST")
        .and_then(Value::as_str)
        .map(split_kuwo_artists)
        .unwrap_or_default();
    let album = v
        .get("ALBUM")
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let album_id = v
        .get("ALBUMID")
        .and_then(|x| {
            x.as_str()
                .map(|s| s.trim().to_string())
                .or_else(|| x.as_i64().map(|n| n.to_string()))
        })
        .filter(|s| !s.is_empty() && s != "0");
    let duration_ms = v
        .get("DURATION")
        .and_then(|d| {
            d.as_u64()
                .or_else(|| d.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
        })
        .filter(|&secs| secs > 0)
        .map(|secs| secs * 1000);
    let cover_url = upgrade_https(
        v.get("hts_MVPIC")
            .or_else(|| v.get("web_albumpic_short"))
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(|p| {
                if p.starts_with("http") {
                    p.to_string()
                } else {
                    format!("https://img1.kuwo.cn/star/albumcover/{p}")
                }
            }),
    );
    let release_date = v
        .get("RELEASEDATE")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    let track_number = v
        .get("TRACK")
        .or_else(|| v.get("INDEX"))
        .and_then(|x| {
            x.as_u64()
                .or_else(|| x.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
        })
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let genres = v
        .get("GENRE")
        .or_else(|| v.get("genre"))
        .or_else(|| v.get("TAG"))
        .and_then(Value::as_str)
        .map(split_genre_string)
        .unwrap_or_default();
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
        release_date,
        track_number,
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
    let description = artist
        .get("INFO")
        .or_else(|| artist.get("info"))
        .or_else(|| artist.get("DES"))
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(pic),
        description,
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
        .filter(|s| !s.trim().is_empty())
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
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let resolved_name = album
        .get("name")
        .or_else(|| album.get("NAME"))
        .and_then(Value::as_str)
        .map(decode_html_entities)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let artists = album
        .get("artist")
        .or_else(|| album.get("ARTIST"))
        .and_then(Value::as_str)
        .map(split_kuwo_artists)
        .unwrap_or_default();
    let track_count = album
        .get("songnum")
        .or_else(|| album.get("SONGNUM"))
        .and_then(|x| {
            x.as_u64()
                .or_else(|| x.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
        })
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let genres = album
        .get("genre")
        .or_else(|| album.get("GENRE"))
        .and_then(Value::as_str)
        .map(split_genre_string)
        .unwrap_or_default();
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(pic),
        year: pub_date.as_deref().and_then(extract_year),
        release_date: pub_date,
        album_name: resolved_name,
        artists,
        track_count,
        genres,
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
    let text = resp.text().await.ok()?;
    let data: Value = serde_json::from_str(&text.replace('\'', "\"")).ok()?;
    let name = data
        .get("name")
        .or_else(|| data.get("album"))
        .and_then(Value::as_str)
        .map(|s| decode_html_entities(s).trim().to_string())
        .filter(|s| !s.is_empty())?;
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
    let release_date = data
        .get("pub")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    let genres = data
        .get("tag")
        .or_else(|| data.get("genre"))
        .and_then(Value::as_str)
        .map(split_genre_string)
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
                    let title = item
                        .get("name")
                        .or_else(|| item.get("SONGNAME"))
                        .and_then(Value::as_str)
                        .map(|s| decode_html_entities(s).trim().to_string())
                        .filter(|s| !s.is_empty())?;
                    let track_artists = item
                        .get("artist")
                        .or_else(|| item.get("ARTIST"))
                        .and_then(Value::as_str)
                        .map(split_kuwo_artists)
                        .unwrap_or_else(|| artists.clone());
                    let duration_ms = item
                        .get("duration")
                        .or_else(|| item.get("DURATION"))
                        .and_then(|v| {
                            v.as_u64()
                                .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
                        })
                        .filter(|&d| d > 0)
                        .map(|d| d * 1000);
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
                        duration_ms,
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
        record_label: data
            .get("company")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        description: data
            .get("info")
            .and_then(Value::as_str)
            .map(|s| decode_html_entities(s).trim().to_string())
            .filter(|s| !s.is_empty()),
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
    let target = name.trim().to_ascii_lowercase();
    let hot_songs: Vec<StreamingTrack> = songs_res
        .map(|(items, _)| {
            items
                .into_iter()
                .filter(|t| {
                    t.artists
                        .iter()
                        .any(|a| a.trim().to_ascii_lowercase().contains(&target))
                })
                .take(limit)
                .collect()
        })
        .unwrap_or_default();
    if meta.is_none() && hot_songs.is_empty() {
        return Ok(None);
    }
    let m = meta.unwrap_or_default();
    let id = m
        .platform_ids
        .get("kw")
        .cloned()
        .unwrap_or_else(|| format!("name:{name}"));
    Ok(Some(ProviderArtistDetail {
        artist: Some(StreamingArtist {
            platform: StreamingPlatform::Kw,
            id,
            name: name.to_string(),
            image_url: m.image_url,
            web_url: None,
            source: None,
        }),
        description: m.description,
        genres: m.genres,
        album_count: None,
        song_count: (!hot_songs.is_empty()).then_some(hot_songs.len() as u32),
        hot_songs,
        albums: Vec::new(),
    }))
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
    let safe_name = name_hint
        .map(str::trim)
        .filter(|s| !s.is_empty() && !is_bare_numeric_id(s));
    let query = match (safe_name, artist_hint) {
        (Some(n), Some(a)) => format!("{a} {n}"),
        (Some(n), _) => n.to_string(),
        _ => return Ok(None),
    };
    let meta = enrich_album(client, safe_name.unwrap_or(&query), artist_hint).await;
    let (tracks, _) = search_songs(client, &query, 1, 50).await?;
    let filtered: Vec<StreamingTrack> = tracks
        .into_iter()
        .filter(|t| {
            t.album_id.as_deref() == Some(album_id)
                || safe_name.is_some_and(|n| {
                    t.album
                        .as_deref()
                        .is_some_and(|ta| ta.eq_ignore_ascii_case(n))
                })
        })
        .collect();
    if meta.is_none() && filtered.is_empty() {
        return Ok(None);
    }
    let m = meta.unwrap_or_default();
    let first = filtered.first();
    let total_ms: u64 = filtered.iter().filter_map(|t| t.duration_ms).sum();
    let album = StreamingAlbum {
        platform: StreamingPlatform::Kw,
        id: album_id.to_string(),
        name: m
            .album_name
            .or_else(|| first.and_then(|t| t.album.clone()))
            .or_else(|| safe_name.map(String::from))
            .unwrap_or_default(),
        artists: if !m.artists.is_empty() {
            m.artists
        } else {
            first.map(|t| t.artists.clone()).unwrap_or_default()
        },
        artist_ids: Vec::new(),
        cover_url: m
            .image_url
            .or_else(|| first.and_then(|t| t.cover_url.clone())),
        year: m.year.or_else(|| first.and_then(|t| t.year)),
        release_date: m
            .release_date
            .or_else(|| first.and_then(|t| t.release_date.clone())),
        song_count: m
            .track_count
            .or_else(|| (!filtered.is_empty()).then_some(filtered.len() as u32)),
        duration_ms: (total_ms > 0).then_some(total_ms),
        release_type: Some("album".into()),
        record_label: m.record_label,
        description: m.description,
        genres: m.genres,
        web_url: Some(format!("https://www.kuwo.cn/album_detail/{album_id}")),
    };
    Ok(Some((album, filtered)))
}

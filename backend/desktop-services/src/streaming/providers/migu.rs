use super::{
    extract_year, is_bare_numeric_id, is_placeholder_image_url, pick_best_match,
    search_best_song_match, track_to_enriched_meta, ProviderArtistDetail, DESKTOP_UA,
    ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingArtist, StreamingPlatform,
    StreamingQuality, StreamingTrack,
};
use crate::streaming::song_match::is_unknown_album;
use serde_json::{json, Value};

const SEARCH_URL: &str = "https://pd.musicapp.migu.cn/MIGUM3.0/v1.0/content/search_all.do";

pub fn parse_search_response(data: &Value) -> (Vec<StreamingTrack>, bool) {
    let Some(list) = data
        .pointer("/songResultData/result")
        .and_then(Value::as_array)
    else {
        return (Vec::new(), false);
    };
    let total = data
        .pointer("/songResultData/totalCount")
        .and_then(|v| {
            v.as_u64()
                .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
        })
        .unwrap_or(0);
    let items: Vec<StreamingTrack> = list.iter().filter_map(parse_song_value).collect();
    (items, total as usize > list.len())
}

fn parse_duration_field(raw: &Value) -> Option<u64> {
    if let Some(secs) = raw.as_u64() {
        return (secs > 0).then_some(secs * 1000);
    }
    let s = raw.as_str()?.trim();
    if s.is_empty() {
        return None;
    }
    if s.contains(':') {
        let mut total = 0u64;
        for part in s.split(':') {
            let n: u64 = part.trim().parse().ok()?;
            total = total * 60 + n;
        }
        return (total > 0).then_some(total * 1000);
    }
    let num: u64 = s.parse().ok()?;
    (num > 0).then_some(num * 1000)
}

fn parse_migu_duration_ms(v: &Value) -> Option<u64> {
    v.get("duration")
        .and_then(parse_duration_field)
        .or_else(|| v.get("length").and_then(parse_duration_field))
}

fn parse_migu_genres(v: &Value) -> Vec<String> {
    if let Some(arr) = v.get("tags").and_then(Value::as_array) {
        let list: Vec<String> = arr
            .iter()
            .filter_map(|item| {
                item.as_str()
                    .or_else(|| item.get("name").and_then(Value::as_str))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from)
            })
            .collect();
        if !list.is_empty() {
            return list;
        }
    }
    v.get("genre")
        .or_else(|| v.get("style"))
        .or_else(|| v.get("tags"))
        .and_then(Value::as_str)
        .map(split_genre_string)
        .unwrap_or_default()
}

pub fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let copyright_id = v
        .get("copyrightId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let id = v
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .or_else(|| copyright_id.clone())?;
    let title = v.get("name").and_then(Value::as_str)?.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v.get("singers").and_then(Value::as_array) {
        for s in arr {
            if let Some(name) = s.get("name").and_then(Value::as_str).map(str::trim) {
                if !name.is_empty() {
                    artists.push(name.to_string());
                    let aid = s
                        .get("id")
                        .and_then(|x| {
                            x.as_str()
                                .map(String::from)
                                .or_else(|| x.as_i64().filter(|&n| n > 0).map(|n| n.to_string()))
                        })
                        .unwrap_or_default();
                    artist_ids.push(aid);
                }
            }
        }
    }
    let album_obj = v
        .get("albums")
        .and_then(Value::as_array)
        .and_then(|a| a.first());
    let album = album_obj
        .and_then(|a| a.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let album_id = album_obj
        .and_then(|a| a.get("id"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let cover_url = upgrade_https(
        v.get("imgItems")
            .and_then(Value::as_array)
            .and_then(|arr| arr.last())
            .and_then(|i| i.get("img"))
            .and_then(Value::as_str)
            .map(String::from),
    );
    let mut qualities = Vec::new();
    if let Some(rates) = v.get("rateFormats").and_then(Value::as_array) {
        for r in rates {
            match r.get("formatType").and_then(Value::as_str) {
                Some("SQ") => qualities.push(StreamingQuality {
                    label: "FLAC".into(),
                    format: Some("flac".into()),
                    bitrate_kbps: None,
                }),
                Some("HQ") => qualities.push(StreamingQuality {
                    label: "320K".into(),
                    format: Some("mp3".into()),
                    bitrate_kbps: Some(320),
                }),
                _ => {}
            }
        }
    }
    let release_date = v
        .get("publishDate")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    let track_number = v
        .get("trackNo")
        .or_else(|| v.get("songIndex"))
        .or_else(|| v.get("index"))
        .and_then(|x| {
            x.as_u64()
                .or_else(|| x.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
        })
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    Some(StreamingTrack {
        platform: StreamingPlatform::Mg,
        clean_title: clean_title(&title),
        title,
        aliases: Vec::new(),
        artists,
        artist_ids,
        album,
        album_id,
        duration_ms: parse_migu_duration_ms(v),
        cover_url,
        year,
        release_date,
        track_number,
        genres: parse_migu_genres(v),
        description: None,
        qualities,
        page_count: None,
        web_url: copyright_id
            .as_deref()
            .map(|cid| format!("https://music.migu.cn/v3/music/song/{cid}")),
        extra: json!({ "copyrightId": copyright_id }),
        id,
        score: None,
    })
}

async fn migu_search(
    client: &reqwest::Client,
    keyword: &str,
    search_switch: &str,
    page: u32,
    limit: u32,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    let resp = client
        .get(SEARCH_URL)
        .timeout(timeout)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", "https://music.migu.cn/")
        .query(&[
            ("ua", "Android_migu"),
            ("version", "5.0.1"),
            ("text", keyword),
            ("pageNo", &page.max(1).to_string()),
            ("pageSize", &limit.to_string()),
            ("searchSwitch", search_switch),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Migu HTTP {}", resp.status().as_u16()));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn search_songs(
    client: &reqwest::Client,
    query: &str,
    page: u32,
    limit: u32,
) -> Result<(Vec<StreamingTrack>, bool), String> {
    let data = migu_search(
        client,
        query,
        r#"{"song":1,"album":0,"singer":0,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":0}"#,
        page,
        limit,
        SEARCH_TIMEOUT,
    )
    .await?;
    Ok(parse_search_response(&data))
}

pub async fn enrich_artist(client: &reqwest::Client, name: &str) -> Option<EnrichedMetadata> {
    let data = migu_search(
        client,
        name,
        r#"{"song":0,"album":0,"singer":1,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":0}"#,
        1,
        3,
        ENRICH_TIMEOUT,
    )
    .await
    .ok()?;
    let singers = data.pointer("/singerResultData/result")?.as_array()?;
    let singer = pick_best_match(singers, name, |s| s.get("name").and_then(Value::as_str))?;
    let img = singer
        .get("singerPicUrl")
        .and_then(Value::as_array)
        .and_then(|arr| arr.last())
        .and_then(|i| i.get("img"))
        .and_then(Value::as_str)
        .filter(|u| !is_placeholder_image_url(u))
        .map(String::from);
    let description = singer
        .get("intro")
        .or_else(|| singer.get("brief"))
        .or_else(|| singer.get("singerDesc"))
        .or_else(|| singer.get("summary"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(img),
        description,
        ..Default::default()
    };
    if let Some(id) = singer.get("id").and_then(Value::as_str) {
        meta.platform_ids.insert("mg".into(), id.to_string());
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
    let data = migu_search(
        client,
        &keyword,
        r#"{"song":0,"album":1,"singer":0,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":0}"#,
        1,
        3,
        ENRICH_TIMEOUT,
    )
    .await
    .ok()?;
    let albums = data.pointer("/albumResultData/result")?.as_array()?;
    let album = pick_best_match(albums, album_name, |a| {
        a.get("name").and_then(Value::as_str)
    })?;
    let img = album
        .get("imgItems")
        .and_then(Value::as_array)
        .and_then(|arr| arr.last())
        .and_then(|i| i.get("img"))
        .and_then(Value::as_str)
        .map(String::from);
    let pub_date = album
        .get("publishDate")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let resolved_name = album
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let artists = album
        .get("singers")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    s.get("name")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|x| !x.is_empty())
                        .map(String::from)
                })
                .collect::<Vec<_>>()
        })
        .filter(|a| !a.is_empty())
        .unwrap_or_else(|| {
            album
                .get("singerName")
                .and_then(Value::as_str)
                .map(|s| {
                    s.split(['、', '&', ',', '，'])
                        .map(str::trim)
                        .filter(|p| !p.is_empty())
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default()
        });
    let track_count = album
        .get("songNum")
        .or_else(|| album.get("songCount"))
        .and_then(|x| {
            x.as_u64()
                .or_else(|| x.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
        })
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let description = album
        .get("intro")
        .or_else(|| album.get("summary"))
        .or_else(|| album.get("description"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(img),
        year: pub_date.as_deref().and_then(extract_year),
        release_date: pub_date,
        album_name: resolved_name,
        artists,
        track_count,
        description,
        genres: parse_migu_genres(album),
        ..Default::default()
    };
    if let Some(id) = album.get("id").and_then(Value::as_str) {
        meta.platform_ids.insert("mg".into(), id.to_string());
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
    Some(track_to_enriched_meta("mg", track))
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
        .get("mg")
        .cloned()
        .unwrap_or_else(|| format!("name:{name}"));
    Ok(Some(ProviderArtistDetail {
        artist: Some(StreamingArtist {
            platform: StreamingPlatform::Mg,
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
        platform: StreamingPlatform::Mg,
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
        web_url: None,
    };
    Ok(Some((album, filtered)))
}

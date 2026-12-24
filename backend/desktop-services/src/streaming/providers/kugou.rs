use super::{
    extract_year, is_bare_numeric_id, is_placeholder_image_url, pick_best_match,
    search_best_song_match, ProviderArtistDetail, DESKTOP_UA, ENRICH_TIMEOUT, SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, normalize_match_text, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingArtist, StreamingPlatform,
    StreamingQuality, StreamingTrack,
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
            for child in grp.iter().take(2) {
                if let Some(track) = parse_song_value(child) {
                    items.push(track);
                }
            }
        }
    }
    let total = data
        .pointer("/data/total")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    (items, total as usize > lists.len())
}

pub fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let hash = v
        .get("FileHash")
        .or_else(|| v.get("hash"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())?
        .to_string();
    let title = v
        .get("SongName")
        .or_else(|| v.get("songname"))
        .and_then(Value::as_str)
        .map(clean_title)
        .filter(|s| !s.is_empty())?;
    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(arr) = v.get("Singers").and_then(Value::as_array) {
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
    if artists.is_empty() {
        if let Some(s) = v.get("SingerName").and_then(Value::as_str) {
            artists = s
                .split(['、', '&', ',', '，'])
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .map(String::from)
                .collect();
        }
    }
    let album = v
        .get("AlbumName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let album_id = v
        .get("AlbumID")
        .and_then(|x| {
            x.as_str()
                .map(String::from)
                .or_else(|| x.as_i64().map(|n| n.to_string()))
        })
        .filter(|s| !s.is_empty() && s != "0");
    let duration_ms = v
        .get("Duration")
        .or_else(|| v.get("duration"))
        .and_then(Value::as_u64)
        .filter(|&s| s > 0)
        .map(|s| s * 1000);
    let cover_url = normalize_kugou_img(v.get("Image").and_then(Value::as_str));
    let mut qualities = Vec::new();
    if v.get("ResFileHash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "Hi-Res".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("SQFileHash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "FLAC".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("HQFileHash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "320K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(320),
        });
    }
    let release_date = v
        .get("PublishTime")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    let track_number = v
        .get("Track")
        .or_else(|| v.get("AlbumIndex"))
        .or_else(|| v.get("track_no"))
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let genres = v
        .get("Genre")
        .or_else(|| v.get("genre"))
        .or_else(|| v.get("Tag"))
        .and_then(Value::as_str)
        .map(split_genre_string)
        .unwrap_or_default();
    let mut aliases = Vec::new();
    for key in ["OriSongName", "Suffix"] {
        if let Some(raw) = v.get(key).and_then(Value::as_str) {
            let trimmed = raw
                .trim()
                .trim_matches(|c| c == '(' || c == ')' || c == '（' || c == '）')
                .trim();
            if !trimmed.is_empty()
                && !trimmed.eq_ignore_ascii_case(&title)
                && !aliases
                    .iter()
                    .any(|a: &String| a.eq_ignore_ascii_case(trimmed))
            {
                aliases.push(trimmed.to_string());
            }
        }
    }
    Some(StreamingTrack {
        platform: StreamingPlatform::Kg,
        clean_title: title.clone(),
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
    let sig = md5_hex(&format!("{SIGNATURE_SALT}{payload}{SIGNATURE_SALT}"));
    params.insert("signature".into(), sig);
    let resp = client
        .get(SEARCH_URL)
        .timeout(timeout)
        .query(&params)
        .header("KG-CLIENTTIMEMS", ms.to_string())
        .header("KG-RC", "1")
        .header("KG-Rec", "1")
        .header("mid", &mid)
        .header("x-router", "complexsearch.kugou.com")
        .header("User-Agent", "Android14-1070-11070-201-0-SearchSong-wifi")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Kugou HTTP {}", resp.status().as_u16()));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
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

pub async fn enrich_artist(client: &reqwest::Client, name: &str) -> Option<EnrichedMetadata> {
    let resp = client
        .get("https://mobilecdn.kugou.com/api/v3/search/singer")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("keyword", name), ("page", "1"), ("pagesize", "5")])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    let singers = data.pointer("/data/info").and_then(Value::as_array)?;
    let singer = pick_best_match(singers, name, |s| {
        s.get("singername").and_then(Value::as_str)
    })?;
    let id = singer.get("singerid").and_then(|x| {
        x.as_str()
            .map(String::from)
            .or_else(|| x.as_i64().filter(|&n| n > 0).map(|n| n.to_string()))
    })?;
    let mut image_url = normalize_kugou_img(singer.get("imgurl").and_then(Value::as_str))
        .filter(|u| !is_placeholder_image_url(u));
    let mut description = None;
    if let Ok(info_resp) = client
        .get("https://mobilecdn.kugou.com/api/v3/singer/info")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("singerid", id.as_str())])
        .send()
        .await
    {
        if let Ok(info_json) = info_resp.json::<Value>().await {
            if let Some(info) = info_json.get("data") {
                if image_url.is_none() {
                    image_url = normalize_kugou_img(info.get("imgurl").and_then(Value::as_str))
                        .filter(|u| !is_placeholder_image_url(u));
                }
                description = info
                    .get("intro")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from);
            }
        }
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
    let resp = client
        .get("https://mobilecdn.kugou.com/api/v3/album/info")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("albumid", album_id)])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    let info = data.get("data")?;
    let name = info
        .get("albumname")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let artists = info
        .get("singername")
        .and_then(Value::as_str)
        .map(|s| {
            s.split(['、', '&', ',', '，'])
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    let release_date = info
        .get("publishtime")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 4)
        .map(String::from);
    let year = release_date.as_deref().and_then(extract_year);
    Some(StreamingAlbum {
        platform: StreamingPlatform::Kg,
        id: album_id.to_string(),
        name,
        artists,
        artist_ids: Vec::new(),
        cover_url: normalize_kugou_img(info.get("imgurl").and_then(Value::as_str)),
        year,
        release_date,
        song_count: info
            .get("songcount")
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .map(|n| n as u32),
        duration_ms: None,
        release_type: Some("album".into()),
        record_label: info
            .get("company")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        description: info
            .get("intro")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        genres: info
            .get("genre")
            .and_then(Value::as_str)
            .map(split_genre_string)
            .unwrap_or_default(),
        web_url: Some(format!("https://www.kugou.com/album/info/{album_id}.html")),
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
    let mut meta = EnrichedMetadata {
        image_url: track
            .cover_url
            .or_else(|| album_info.as_ref().and_then(|a| a.cover_url.clone())),
        year: track
            .year
            .or_else(|| album_info.as_ref().and_then(|a| a.year)),
        release_date: track
            .release_date
            .or_else(|| album_info.as_ref().and_then(|a| a.release_date.clone())),
        track_number: track.track_number,
        artists: track.artists,
        album_name: track.album,
        description: track
            .description
            .or_else(|| album_info.as_ref().and_then(|a| a.description.clone())),
        genres: if !track.genres.is_empty() {
            track.genres
        } else {
            album_info.map(|a| a.genres).unwrap_or_default()
        },
        ..Default::default()
    };
    meta.platform_ids.insert("kg".into(), track.id);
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
    let resp = match client
        .get("https://mobilecdn.kugou.com/api/v3/album/song")
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("albumid", album_id), ("page", "1"), ("pagesize", "100")])
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return Vec::new(),
    };
    let Ok(data) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let Some(list) = data.pointer("/data/info").and_then(Value::as_array) else {
        return Vec::new();
    };
    list.iter()
        .enumerate()
        .filter_map(|(idx, item)| {
            let mut track = parse_kugou_simple_song(item)?;
            if track.album.is_none() {
                track.album = album.map(|a| a.name.clone());
            }
            if track.album_id.is_none() {
                track.album_id = Some(album_id.to_string());
            }
            if track.cover_url.is_none() {
                track.cover_url = album.and_then(|a| a.cover_url.clone());
            }
            if track.year.is_none() {
                track.year = album.and_then(|a| a.year);
            }
            if track.release_date.is_none() {
                track.release_date = album.and_then(|a| a.release_date.clone());
            }
            if track.genres.is_empty() {
                if let Some(a) = album {
                    track.genres = a.genres.clone();
                }
            }
            if track.track_number.is_none() {
                track.track_number = Some((idx + 1) as u32);
            }
            Some(track)
        })
        .collect()
}

fn parse_kugou_simple_song(v: &Value) -> Option<StreamingTrack> {
    let hash = v
        .get("hash")
        .or_else(|| v.get("FileHash"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())?
        .to_string();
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
        super::split_artist_names(fname_artist)
    } else {
        v.get("singername")
            .and_then(Value::as_str)
            .map(super::split_artist_names)
            .unwrap_or_default()
    };
    let album_id = v
        .get("album_id")
        .or_else(|| v.get("AlbumID"))
        .and_then(|x| {
            x.as_str()
                .map(String::from)
                .or_else(|| x.as_i64().map(|n| n.to_string()))
        })
        .filter(|s| !s.is_empty() && s != "0");
    let duration_ms = v
        .get("duration")
        .or_else(|| v.get("Duration"))
        .and_then(Value::as_u64)
        .filter(|&s| s > 0)
        .map(|s| s * 1000);
    let mut qualities = Vec::new();
    if v.get("sqhash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "FLAC".into(),
            format: Some("flac".into()),
            bitrate_kbps: None,
        });
    }
    if v.get("320hash")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
    {
        qualities.push(StreamingQuality {
            label: "320K".into(),
            format: Some("mp3".into()),
            bitrate_kbps: Some(320),
        });
    }
    let track_number = v
        .get("track_no")
        .or_else(|| v.get("Track"))
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    Some(StreamingTrack {
        platform: StreamingPlatform::Kg,
        id: hash.clone(),
        clean_title: clean_title(&title),
        title,
        aliases: Vec::new(),
        artists,
        artist_ids: Vec::new(),
        album: v
            .get("album_name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        album_id,
        duration_ms,
        cover_url: normalize_kugou_img(v.get("imgurl").and_then(Value::as_str)),
        year: None,
        release_date: None,
        track_number,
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
    let resp = client
        .get("https://mobilecdn.kugou.com/api/v3/search/singer")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("keyword", name), ("format", "json")])
        .send()
        .await
        .ok()?;
    let data = resp.json::<Value>().await.ok()?;
    let list = data.pointer("/data/info").and_then(Value::as_array)?;
    let matched = pick_best_match(list, name, |item| {
        item.get("singername").and_then(Value::as_str)
    })?;
    matched
        .get("singerid")
        .and_then(|v| {
            v.as_i64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(String::from))
        })
        .filter(|s| !s.is_empty() && s != "0")
}

pub async fn fetch_artist_albums(
    client: &reqwest::Client,
    artist_id: Option<&str>,
    name: &str,
    limit: usize,
) -> Result<Vec<StreamingAlbum>, String> {
    let sid = match artist_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
    {
        Some(id) => id.to_string(),
        None => match find_kugou_singer_id(client, name).await {
            Some(id) => id,
            None => return Ok(Vec::new()),
        },
    };
    let resp = client
        .get("https://mobilecdn.kugou.com/api/v3/singer/album")
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[
            ("singerid", sid.as_str()),
            ("page", "1"),
            ("pagesize", &limit.clamp(1, 50).to_string()),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "Kugou artist albums HTTP {}",
            resp.status().as_u16()
        ));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let Some(list) = data.pointer("/data/info").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    let albums = list
        .iter()
        .filter_map(|item| {
            let aid = item.get("albumid").and_then(|v| {
                v.as_i64()
                    .map(|n| n.to_string())
                    .or_else(|| v.as_str().map(String::from))
            })?;
            let album_name = item
                .get("albumname")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())?
                .to_string();
            let release_date = item
                .get("publishtime")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| s.len() >= 4)
                .map(String::from);
            let year = release_date.as_deref().and_then(extract_year);
            Some(StreamingAlbum {
                platform: StreamingPlatform::Kg,
                id: aid.clone(),
                name: album_name,
                artists: item
                    .get("singername")
                    .and_then(Value::as_str)
                    .map(super::split_artist_names)
                    .unwrap_or_default(),
                artist_ids: vec![sid.clone()],
                cover_url: normalize_kugou_img(item.get("imgurl").and_then(Value::as_str)),
                year,
                release_date,
                song_count: item
                    .get("songcount")
                    .and_then(Value::as_u64)
                    .filter(|&n| n > 0)
                    .map(|n| n as u32),
                duration_ms: None,
                release_type: Some("album".into()),
                record_label: None,
                description: item
                    .get("intro")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from),
                genres: Vec::new(),
                web_url: Some(format!("https://www.kugou.com/album/info/{aid}.html")),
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
    let sid = match artist_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
    {
        Some(id) => Some(id.to_string()),
        None => find_kugou_singer_id(client, name).await,
    };
    if let Some(id) = sid {
        let resp = client
            .get("https://mobilecdn.kugou.com/api/v3/singer/song")
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[
                ("singerid", id.as_str()),
                ("sorttype", "2"),
                ("page", "1"),
                ("pagesize", &limit.clamp(1, 50).to_string()),
            ])
            .send()
            .await;
        if let Ok(r) = resp {
            if r.status().is_success() {
                if let Ok(data) = r.json::<Value>().await {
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
    let sid = match artist_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
    {
        Some(id) => id.to_string(),
        None => match find_kugou_singer_id(client, name).await {
            Some(id) => id,
            None => return Ok(None),
        },
    };
    let (info_resp, songs_res, albums_res) = tokio::join!(
        client
            .get("https://mobilecdn.kugou.com/api/v3/singer/info")
            .timeout(ENRICH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[("singerid", sid.as_str())])
            .send(),
        fetch_artist_top_songs(client, Some(&sid), name, limit),
        fetch_artist_albums(client, Some(&sid), name, limit),
    );
    let mut detail = ProviderArtistDetail::default();
    if let Ok(resp) = info_resp {
        if resp.status().is_success() {
            if let Ok(data) = resp.json::<Value>().await {
                if let Some(info) = data.get("data") {
                    let img = normalize_kugou_img(info.get("imgurl").and_then(Value::as_str))
                        .filter(|u| !is_placeholder_image_url(u));
                    let resolved_name = info
                        .get("singername")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or(name)
                        .to_string();
                    detail.artist = Some(StreamingArtist {
                        platform: StreamingPlatform::Kg,
                        id: sid.clone(),
                        name: resolved_name,
                        image_url: img,
                        web_url: Some(format!("https://www.kugou.com/singer/info/{sid}.html")),
                        source: None,
                    });
                    detail.description = info
                        .get("intro")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(String::from);
                    detail.album_count = info
                        .get("albumcount")
                        .and_then(Value::as_u64)
                        .filter(|&n| n > 0)
                        .map(|n| n as u32);
                    detail.song_count = info
                        .get("songcount")
                        .and_then(Value::as_u64)
                        .filter(|&n| n > 0)
                        .map(|n| n as u32);
                }
            }
        }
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
        let safe_name = album
            .as_ref()
            .map(|a| a.name.as_str())
            .or(name_hint)
            .map(str::trim)
            .filter(|s| !s.is_empty() && !is_bare_numeric_id(s));
        let query = match (
            safe_name,
            album
                .as_ref()
                .and_then(|a| a.artists.first().map(String::as_str))
                .or(artist_hint),
        ) {
            (Some(n), Some(a)) => format!("{a} {n}"),
            (Some(n), _) => n.to_string(),
            _ => String::new(),
        };
        if !query.is_empty() {
            if let Ok((tracks, _)) = search_songs(client, &query, 1, 50).await {
                filtered = tracks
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
                .or_else(|| {
                    name_hint
                        .filter(|s| !is_bare_numeric_id(s))
                        .map(String::from)
                })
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
            web_url: Some(format!("https://www.kugou.com/album/info/{album_id}.html")),
        }
    });
    if resolved_album.song_count.is_none() && !filtered.is_empty() {
        resolved_album.song_count = Some(filtered.len() as u32);
    }
    let total_ms: u64 = filtered.iter().filter_map(|t| t.duration_ms).sum();
    if resolved_album.duration_ms.is_none() && total_ms > 0 {
        resolved_album.duration_ms = Some(total_ms);
    }
    Ok(Some((resolved_album, filtered)))
}

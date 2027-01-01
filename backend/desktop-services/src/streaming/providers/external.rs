use super::{extract_year, is_placeholder_image_url, ENRICH_TIMEOUT};
use crate::streaming::clean::{normalize_match_text, similarity_score, upgrade_https};
use crate::streaming::model::{EnrichedMetadata, StreamingArtist, StreamingPlatform};
use crate::streaming::song_match::{
    core_song_title, first_artist_hint, is_unknown_album, strip_song_title_noise, tokenize_artists,
};
use serde_json::Value;

const MB_UA: &str = "Hibiki/0.1 (https://github.com/jeffvli/feishin)";

fn extract_mb_artists(v: &Value) -> Vec<String> {
    v.get("artist-credit")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    c.get("name")
                        .or_else(|| c.pointer("/artist/name"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_musicbrainz_album(data: &Value) -> Option<EnrichedMetadata> {
    let rg = data.get("release-groups")?.as_array()?.first()?;
    let mbz_id = rg.get("id").and_then(Value::as_str)?.to_string();
    let first_date = rg
        .get("first-release-date")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let releases = rg.get("releases").and_then(Value::as_array);
    let first_release = releases.and_then(|arr| arr.first());
    let track_count = rg
        .get("count")
        .and_then(Value::as_u64)
        .or_else(|| {
            first_release
                .and_then(|r| r.get("track-count"))
                .and_then(Value::as_u64)
        })
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let record_label = first_release
        .and_then(|r| r.get("label-info"))
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|li| li.pointer("/label/name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: Some(format!(
            "https://coverartarchive.org/release-group/{mbz_id}/front-500"
        )),
        album_name: rg
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        artists: extract_mb_artists(rg),
        track_count,
        record_label,
        year: first_date.as_deref().and_then(extract_year),
        release_date: first_date,
        genres: extract_mb_tags(rg),
        mbz_id: Some(mbz_id.clone()),
        ..Default::default()
    };
    meta.platform_ids.insert("musicbrainz".into(), mbz_id);
    Some(meta)
}

pub async fn musicbrainz_enrich_album(
    client: &reqwest::Client,
    album_name: &str,
    artist_name: Option<&str>,
) -> Option<EnrichedMetadata> {
    if is_unknown_album(album_name) {
        return None;
    }
    let query = match artist_name.filter(|s| !s.trim().is_empty()) {
        Some(a) => format!("releasegroup:\"{album_name}\" AND artist:\"{a}\""),
        None => format!("releasegroup:\"{album_name}\""),
    };
    let resp = client
        .get("https://musicbrainz.org/ws/2/release-group")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", MB_UA)
        .query(&[("query", query.as_str()), ("fmt", "json"), ("limit", "1")])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    parse_musicbrainz_album(&data)
}

fn extract_mb_tags(value: &Value) -> Vec<String> {
    value
        .get("tags")
        .and_then(Value::as_array)
        .map(|tags| {
            let mut sorted: Vec<(i64, &str)> = tags
                .iter()
                .filter_map(|t| {
                    let name = t.get("name").and_then(Value::as_str)?;
                    let count = t.get("count").and_then(Value::as_i64).unwrap_or(1);
                    Some((count, name))
                })
                .collect();
            sorted.sort_by_key(|a| std::cmp::Reverse(a.0));
            sorted
                .into_iter()
                .take(8)
                .map(|(_, name)| name.to_string())
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_musicbrainz_song(data: &Value) -> Option<(EnrichedMetadata, bool)> {
    let recordings = data.get("recordings")?.as_array()?;
    let rec = recordings
        .iter()
        .find(|r| {
            r.get("tags")
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty())
        })
        .or_else(|| recordings.first())?;
    let mbz_id = rec.get("id").and_then(Value::as_str)?.to_string();
    let genres = extract_mb_tags(rec);
    let needs_artist_genres = genres.is_empty();
    let first_date = rec
        .get("first-release-date")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let first_release = rec
        .get("releases")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first());
    let album_name = first_release
        .and_then(|r| r.get("title"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let first_media = first_release
        .and_then(|r| r.get("media"))
        .and_then(Value::as_array)
        .and_then(|arr| arr.first());
    let track_number = first_media
        .and_then(|m| m.get("track"))
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|t| {
            t.get("number")
                .and_then(|x| {
                    x.as_u64()
                        .or_else(|| x.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
                })
                .or_else(|| t.get("position").and_then(Value::as_u64))
        })
        .or_else(|| {
            first_media
                .and_then(|m| m.get("track-offset"))
                .and_then(Value::as_u64)
                .map(|o| o + 1)
        })
        .filter(|&n| n > 0)
        .map(|n| n as u32);
    let mut meta = EnrichedMetadata {
        artists: extract_mb_artists(rec),
        album_name,
        track_number,
        year: first_date.as_deref().and_then(extract_year),
        release_date: first_date,
        genres,
        mbz_id: Some(mbz_id.clone()),
        ..Default::default()
    };
    meta.platform_ids.insert("musicbrainz".into(), mbz_id);
    Some((meta, needs_artist_genres))
}

pub async fn musicbrainz_enrich_song(
    client: &reqwest::Client,
    title: &str,
    artist_name: Option<&str>,
) -> Option<EnrichedMetadata> {
    let query = match artist_name.filter(|s| !s.trim().is_empty()) {
        Some(a) => format!("recording:\"{title}\" AND artist:\"{a}\""),
        None => format!("recording:\"{title}\""),
    };
    let resp = client
        .get("https://musicbrainz.org/ws/2/recording")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", MB_UA)
        .query(&[("query", query.as_str()), ("fmt", "json"), ("limit", "3")])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    let (mut meta, needs_artist_genres) = parse_musicbrainz_song(&data)?;
    if needs_artist_genres {
        if let Some(artist) = artist_name.filter(|s| !s.trim().is_empty()) {
            if let Some(am) = musicbrainz_enrich_artist(client, artist).await {
                meta.genres = am.genres;
            }
        }
    }
    Some(meta)
}

pub fn parse_musicbrainz_artist(data: &Value) -> Option<EnrichedMetadata> {
    let artist = data.get("artists")?.as_array()?.first()?;
    let mbz_id = artist.get("id").and_then(Value::as_str)?.to_string();
    let mut desc_parts = Vec::new();
    if let Some(disambig) = artist
        .get("disambiguation")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        desc_parts.push(disambig.to_string());
    }
    if let Some(area) = artist
        .pointer("/area/name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        desc_parts.push(area.to_string());
    }
    if let Some(begin) = artist
        .pointer("/life-span/begin")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let end = artist
            .pointer("/life-span/end")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("present");
        desc_parts.push(format!("{begin} - {end}"));
    }
    let description = (!desc_parts.is_empty()).then(|| desc_parts.join(" · "));
    let mut meta = EnrichedMetadata {
        mbz_id: Some(mbz_id.clone()),
        description,
        genres: artist
            .get("tags")
            .and_then(Value::as_array)
            .map(|tags| {
                tags.iter()
                    .filter_map(|t| t.get("name").and_then(Value::as_str).map(String::from))
                    .take(5)
                    .collect()
            })
            .unwrap_or_default(),
        ..Default::default()
    };
    meta.platform_ids.insert("musicbrainz".into(), mbz_id);
    Some(meta)
}

pub async fn musicbrainz_enrich_artist(
    client: &reqwest::Client,
    name: &str,
) -> Option<EnrichedMetadata> {
    let resp = client
        .get("https://musicbrainz.org/ws/2/artist")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", MB_UA)
        .query(&[
            ("query", format!("artist:\"{name}\"").as_str()),
            ("fmt", "json"),
            ("limit", "1"),
        ])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    parse_musicbrainz_artist(&data)
}

fn extract_lastfm_year_date(root: &Value) -> (Option<i32>, Option<String>) {
    let raw = root
        .get("releasedate")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            root.pointer("/wiki/published")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .map(String::from);
    let year = raw.as_deref().and_then(|s| {
        extract_year(s).or_else(|| {
            s.split(|c: char| !c.is_ascii_digit())
                .find_map(|tok| (tok.len() == 4).then(|| tok.parse::<i32>().ok()).flatten())
                .filter(|&y| (1900..=2100).contains(&y))
        })
    });
    (year, raw)
}

fn extract_lastfm_image_from_node(node: Option<&Value>) -> Option<String> {
    node.and_then(Value::as_array)
        .and_then(|imgs| imgs.last())
        .and_then(|i| i.get("#text"))
        .and_then(Value::as_str)
        .filter(|s| !is_placeholder_image_url(s))
        .and_then(|s| upgrade_https(Some(s.to_string())))
}

pub fn parse_lastfm_enrich(data: &Value, entity_type: &str) -> Option<EnrichedMetadata> {
    let root_key = match entity_type {
        "artist" => "artist",
        "album" => "album",
        "song" => "track",
        _ => return None,
    };
    let root = data.get(root_key)?;
    let desc = root
        .pointer("/bio/summary")
        .or_else(|| root.pointer("/wiki/summary"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let image_url = extract_lastfm_image_from_node(root.get("image"))
        .or_else(|| extract_lastfm_image_from_node(root.pointer("/album/image")));
    let genres = root
        .pointer("/toptags/tag")
        .or_else(|| root.pointer("/tags/tag"))
        .and_then(Value::as_array)
        .map(|tags| {
            tags.iter()
                .filter_map(|t| t.get("name").and_then(Value::as_str).map(String::from))
                .take(8)
                .collect()
        })
        .unwrap_or_default();
    let album_name = match entity_type {
        "album" => root
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        "song" => root
            .pointer("/album/title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        _ => None,
    };
    let artists = match entity_type {
        "album" => root
            .get("artist")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| vec![s.to_string()])
            .unwrap_or_default(),
        "song" => root
            .pointer("/artist/name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| vec![s.to_string()])
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    let (year, release_date) = extract_lastfm_year_date(root);
    let track_number = if entity_type == "song" {
        root.pointer("/album/@attr/position")
            .and_then(|x| {
                x.as_u64()
                    .or_else(|| x.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
            })
            .filter(|&n| n > 0)
            .map(|n| n as u32)
    } else {
        None
    };
    let mut track_numbers = std::collections::HashMap::new();
    let mut track_count = None;
    if entity_type == "album" {
        if let Some(tracks) = root.pointer("/tracks/track").and_then(Value::as_array) {
            if !tracks.is_empty() {
                track_count = Some(tracks.len() as u32);
            }
            for (idx, t) in tracks.iter().enumerate() {
                let Some(t_name) = t.get("name").and_then(Value::as_str) else {
                    continue;
                };
                let rank = t
                    .pointer("/@attr/rank")
                    .and_then(|x| {
                        x.as_u64()
                            .or_else(|| x.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
                    })
                    .filter(|&n| n > 0)
                    .map(|n| n as u32)
                    .unwrap_or((idx + 1) as u32);
                let key = normalize_match_text(t_name);
                if !key.is_empty() {
                    track_numbers.entry(key).or_insert(rank);
                }
            }
        }
    }
    Some(EnrichedMetadata {
        image_url,
        description: desc,
        genres,
        album_name,
        artists,
        year,
        release_date,
        track_number,
        track_count,
        track_numbers,
        ..Default::default()
    })
}

pub async fn lastfm_enrich(
    client: &reqwest::Client,
    api_key: &str,
    entity_type: &str,
    name: &str,
    artist: Option<&str>,
) -> Option<EnrichedMetadata> {
    let key = api_key.trim();
    if key.is_empty() || (entity_type == "album" && is_unknown_album(name)) {
        return None;
    }
    let (method, params): (&str, Vec<(&str, &str)>) = match entity_type {
        "artist" => (
            "artist.getinfo",
            vec![("artist", name), ("api_key", key), ("format", "json")],
        ),
        "album" => (
            "album.getinfo",
            vec![
                ("album", name),
                ("artist", artist.unwrap_or("")),
                ("api_key", key),
                ("format", "json"),
            ],
        ),
        "song" => (
            "track.getinfo",
            vec![
                ("track", name),
                ("artist", artist.unwrap_or("")),
                ("api_key", key),
                ("format", "json"),
            ],
        ),
        _ => return None,
    };
    let mut query = vec![("method", method)];
    query.extend(params);
    let resp = client
        .get("https://ws.audioscrobbler.com/2.0/")
        .timeout(ENRICH_TIMEOUT)
        .query(&query)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<Value>().await.ok()?;
    parse_lastfm_enrich(&data, entity_type)
}

pub fn parse_lastfm_similar_artists(data: &Value, limit: usize) -> Vec<StreamingArtist> {
    let list = data
        .pointer("/similarartists/artist")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    list.iter()
        .filter_map(|a| {
            let name = a.get("name").and_then(Value::as_str)?.trim().to_string();
            if name.is_empty() {
                return None;
            }
            let image_url = a
                .get("image")
                .and_then(Value::as_array)
                .and_then(|imgs| imgs.last())
                .and_then(|i| i.get("#text"))
                .and_then(Value::as_str)
                .filter(|s| !is_placeholder_image_url(s))
                .and_then(|s| upgrade_https(Some(s.to_string())));
            Some(StreamingArtist {
                platform: StreamingPlatform::Wy,
                id: format!("lastfm:{name}"),
                web_url: a.get("url").and_then(Value::as_str).map(String::from),
                image_url,
                name,
                source: Some("lastfm".into()),
            })
        })
        .take(limit)
        .collect()
}

pub async fn lastfm_similar_artists(
    client: &reqwest::Client,
    api_key: &str,
    artist: &str,
    limit: usize,
) -> Result<Vec<StreamingArtist>, String> {
    let key = api_key.trim();
    if key.is_empty() || artist.trim().is_empty() {
        return Ok(Vec::new());
    }
    let resp = client
        .get("https://ws.audioscrobbler.com/2.0/")
        .timeout(ENRICH_TIMEOUT)
        .query(&[
            ("method", "artist.getsimilar"),
            ("artist", artist),
            ("api_key", key),
            ("limit", &limit.clamp(1, 20).to_string()),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Last.fm HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    Ok(parse_lastfm_similar_artists(&data, limit))
}

/// Maps Deezer's stable numeric `genre_id` values to canonical taxonomy IDs (locale-independent).
pub fn map_deezer_genre_id(id: u64) -> Option<&'static str> {
    match id {
        132 => Some("pop"),
        152 => Some("rock"),
        106 | 113 => Some("electronic"),
        116 => Some("hiphop"),
        165 => Some("rnb"),
        129 => Some("jazz"),
        98 => Some("classical"),
        466 => Some("folk"),
        85 => Some("indie"),
        464 => Some("metal"),
        173 => Some("soundtrack"),
        169 => Some("funk_soul"),
        153 => Some("blues"),
        84 => Some("country"),
        197 => Some("latin"),
        144 => Some("reggae"),
        _ => None,
    }
}

fn has_han_chars(s: &str) -> bool {
    s.chars().any(|c| matches!(c as u32, 0x4E00..=0x9FFF))
}

fn select_itunes_countries(title: &str, artist: Option<&str>) -> &'static [&'static str] {
    let clean_title = strip_song_title_noise(title);
    let primary_artist = first_artist_hint(artist);
    let (mut kana, mut hangul, mut cjk) = (false, false, false);
    for ch in clean_title
        .chars()
        .chain(primary_artist.as_deref().into_iter().flat_map(str::chars))
    {
        match ch as u32 {
            0x3040..=0x30FF | 0x31F0..=0x31FF => kana = true,
            0xAC00..=0xD7AF => hangul = true,
            0x4E00..=0x9FFF => cjk = true,
            _ => {}
        }
    }
    match (kana, hangul, cjk) {
        (true, _, _) => &["jp", "us"],
        (_, true, _) => &["kr", "us"],
        (_, _, true) => &["hk", "jp"],
        _ => &["us", "jp"],
    }
}

fn song_candidate_matches(
    q_title: &str,
    q_artist: Option<&str>,
    c_title: &str,
    c_artist: &str,
    q_ms: Option<u64>,
    c_ms: Option<u64>,
) -> bool {
    let (qt, ct) = (core_song_title(q_title), core_song_title(c_title));
    let dur_diff = match (q_ms.filter(|&d| d > 0), c_ms.filter(|&d| d > 0)) {
        (Some(q), Some(c)) => Some(q.abs_diff(c)),
        _ => None,
    };
    if dur_diff.is_some_and(|d| d > 15_000) {
        return false;
    }
    let tight_dur = dur_diff.is_some_and(|d| d <= 6_000);
    let s2t_title_ok = tight_dur
        && has_han_chars(&qt)
        && has_han_chars(&ct)
        && qt.chars().count().abs_diff(ct.chars().count()) <= 1;
    let title_ok = !qt.is_empty()
        && !ct.is_empty()
        && (qt == ct
            || ct.contains(&qt)
            || qt.contains(&ct)
            || similarity_score(&qt, &ct) >= 0.72
            || s2t_title_ok);
    if !title_ok {
        return false;
    }
    let Some(qa) = q_artist.map(str::trim).filter(|s| !s.is_empty()) else {
        return true;
    };
    let cn = normalize_match_text(c_artist);
    if cn.is_empty() {
        return false;
    }
    let c_tokens = tokenize_artists(c_artist);
    for tok in tokenize_artists(qa) {
        if cn.contains(tok.as_str())
            || c_tokens.iter().any(|ct| {
                tok == *ct
                    || ct.contains(tok.as_str())
                    || tok.contains(ct.as_str())
                    || similarity_score(&tok, ct) >= 0.65
                    || cjk_overlap(&tok, ct)
            })
        {
            return true;
        }
    }
    if tight_dur {
        let pa = normalize_match_text(&first_artist_hint(Some(qa)).unwrap_or_default());
        if (has_han_chars(&pa)
            && has_han_chars(&cn)
            && pa.chars().count().abs_diff(cn.chars().count()) <= 1)
            || (qa.is_ascii() != c_artist.is_ascii())
        {
            return true;
        }
    }
    qa.is_ascii() != c_artist.is_ascii()
}

fn cjk_overlap(a: &str, b: &str) -> bool {
    if a.is_ascii() || b.is_ascii() {
        return false;
    }
    let (ac, bc): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let max_len = ac.len().max(bc.len());
    (2..=6).contains(&max_len)
        && (ac.iter().filter(|c| bc.contains(c)).count() as f32 / max_len as f32) >= 0.6
}

pub fn parse_itunes_song(
    data: &Value,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<u64>,
) -> Option<EnrichedMetadata> {
    let results = data.get("results")?.as_array()?;
    for item in results {
        let Some(c_title) = item.get("trackName").and_then(Value::as_str) else {
            continue;
        };
        let c_artist = item.get("artistName").and_then(Value::as_str).unwrap_or("");
        let c_ms = item.get("trackTimeMillis").and_then(Value::as_u64);
        let Some(genre) = item
            .get("primaryGenreName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if song_candidate_matches(title, artist, c_title, c_artist, duration_ms, c_ms) {
            return Some(EnrichedMetadata {
                genres: vec![genre.to_string()],
                ..Default::default()
            });
        }
    }
    None
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ItunesGenreLookup {
    pub genre: Option<String>,
    pub rate_limited: bool,
}

pub async fn itunes_lookup_song_genre(
    client: &reqwest::Client,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<u64>,
) -> ItunesGenreLookup {
    let clean = strip_song_title_noise(title);
    let primary = first_artist_hint(artist);
    let term = primary
        .as_deref()
        .map_or(clean.clone(), |a| format!("{clean} {a}"));
    for country in select_itunes_countries(title, artist) {
        let Ok(resp) = client
            .get("https://itunes.apple.com/search")
            .timeout(ENRICH_TIMEOUT)
            .header("User-Agent", MB_UA)
            .query(&[
                ("term", term.as_str()),
                ("media", "music"),
                ("entity", "song"),
                ("country", *country),
                ("lang", "en_us"),
                ("limit", "5"),
            ])
            .send()
            .await
        else {
            continue;
        };
        if resp.status().as_u16() == 429 || resp.status().as_u16() == 403 {
            return ItunesGenreLookup {
                genre: None,
                rate_limited: true,
            };
        }
        if !resp.status().is_success() {
            continue;
        }
        if let Ok(data) = resp.json::<Value>().await {
            if let Some(meta) = parse_itunes_song(&data, title, artist, duration_ms) {
                return ItunesGenreLookup {
                    genre: meta.genres.into_iter().next(),
                    rate_limited: false,
                };
            }
        }
    }
    ItunesGenreLookup::default()
}

pub async fn itunes_lookup_artist_genre(
    client: &reqwest::Client,
    title: &str,
    artist: &str,
) -> ItunesGenreLookup {
    let Some(primary) = first_artist_hint(Some(artist)) else {
        return ItunesGenreLookup::default();
    };
    let country = select_itunes_countries(title, Some(&primary))[0];
    let Ok(resp) = client
        .get("https://itunes.apple.com/search")
        .timeout(ENRICH_TIMEOUT)
        .header("User-Agent", MB_UA)
        .query(&[
            ("term", primary.as_str()),
            ("media", "music"),
            ("entity", "musicArtist"),
            ("country", country),
            ("lang", "en_us"),
            ("limit", "3"),
        ])
        .send()
        .await
    else {
        return ItunesGenreLookup::default();
    };
    if resp.status().as_u16() == 429 || resp.status().as_u16() == 403 {
        return ItunesGenreLookup {
            genre: None,
            rate_limited: true,
        };
    }
    if !resp.status().is_success() {
        return ItunesGenreLookup::default();
    }
    let Ok(data) = resp.json::<Value>().await else {
        return ItunesGenreLookup::default();
    };
    let pa = normalize_match_text(&primary);
    let genre = data
        .get("results")
        .and_then(Value::as_array)
        .and_then(|arr| {
            arr.iter().find_map(|item| {
                let ca = normalize_match_text(item.get("artistName")?.as_str()?);
                let g = item.get("primaryGenreName")?.as_str()?.trim();
                if g.is_empty() || ca.is_empty() {
                    return None;
                }
                let matched = pa == ca
                    || pa.contains(&ca)
                    || ca.contains(&pa)
                    || similarity_score(&pa, &ca) >= 0.7
                    || (has_han_chars(&pa)
                        && has_han_chars(&ca)
                        && pa.chars().count() == ca.chars().count());
                matched.then(|| g.to_string())
            })
        });
    ItunesGenreLookup {
        genre,
        rate_limited: false,
    }
}

pub async fn itunes_enrich_song(
    client: &reqwest::Client,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<u64>,
) -> Option<EnrichedMetadata> {
    let lookup = itunes_lookup_song_genre(client, title, artist, duration_ms).await;
    lookup.genre.map(|g| EnrichedMetadata {
        genres: vec![g],
        ..Default::default()
    })
}

pub async fn deezer_enrich_song(
    client: &reqwest::Client,
    title: &str,
    artist: Option<&str>,
    duration_ms: Option<u64>,
) -> Option<EnrichedMetadata> {
    let clean = strip_song_title_noise(title);
    let q = artist
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or(clean.clone(), |a| {
            format!("track:\"{clean}\" artist:\"{a}\"")
        });
    let resp = client
        .get("https://api.deezer.com/search")
        .timeout(ENRICH_TIMEOUT)
        .header("Accept-Language", "en")
        .query(&[("q", q.as_str()), ("limit", "5")])
        .send()
        .await
        .ok()?;
    let data = resp.json::<Value>().await.ok()?;
    let album_id = data.get("data")?.as_array()?.iter().find_map(|item| {
        let c_title = item.get("title")?.as_str()?;
        let c_artist = item
            .pointer("/artist/name")
            .and_then(Value::as_str)
            .unwrap_or("");
        let c_ms = item
            .get("duration")
            .and_then(Value::as_u64)
            .map(|s| s * 1000);
        song_candidate_matches(title, artist, c_title, c_artist, duration_ms, c_ms)
            .then(|| item.pointer("/album/id").and_then(Value::as_u64))
            .flatten()
    })?;
    let alb = client
        .get(format!("https://api.deezer.com/album/{album_id}"))
        .timeout(ENRICH_TIMEOUT)
        .header("Accept-Language", "en")
        .send()
        .await
        .ok()?
        .json::<Value>()
        .await
        .ok()?;
    let genres: Vec<String> = alb
        .pointer("/genres/data")
        .and_then(Value::as_array)?
        .iter()
        .filter_map(|g| {
            g.get("id")
                .and_then(Value::as_u64)
                .and_then(map_deezer_genre_id)
                .map(str::to_string)
                .or_else(|| {
                    g.get("name")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                })
        })
        .collect();
    (!genres.is_empty()).then(|| EnrichedMetadata {
        genres,
        ..Default::default()
    })
}

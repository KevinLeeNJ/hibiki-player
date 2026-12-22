use super::{extract_year, is_placeholder_image_url, ENRICH_TIMEOUT};
use crate::streaming::clean::upgrade_https;
use crate::streaming::model::EnrichedMetadata;
use crate::streaming::song_match::is_unknown_album;
use serde_json::Value;

const MB_UA: &str = "Hibiki/0.1 (https://github.com/jeffvli/feishin)";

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
    let rg = data.get("release-groups")?.as_array()?.first()?;
    let mbz_id = rg.get("id").and_then(Value::as_str)?.to_string();
    let first_date = rg
        .get("first-release-date")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: Some(format!(
            "https://coverartarchive.org/release-group/{mbz_id}/front-500"
        )),
        year: first_date.as_deref().and_then(extract_year),
        release_date: first_date,
        mbz_id: Some(mbz_id.clone()),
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
    let artist = data.get("artists")?.as_array()?.first()?;
    let mbz_id = artist.get("id").and_then(Value::as_str)?.to_string();
    let mut meta = EnrichedMetadata {
        mbz_id: Some(mbz_id.clone()),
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
    let root = data.get(entity_type)?;
    let desc = root
        .pointer("/bio/summary")
        .or_else(|| root.pointer("/wiki/summary"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let image_url = root
        .get("image")
        .and_then(Value::as_array)
        .and_then(|imgs| imgs.last())
        .and_then(|i| i.get("#text"))
        .and_then(Value::as_str)
        .filter(|s| !is_placeholder_image_url(s))
        .and_then(|s| upgrade_https(Some(s.to_string())));
    Some(EnrichedMetadata {
        image_url,
        description: desc,
        ..Default::default()
    })
}

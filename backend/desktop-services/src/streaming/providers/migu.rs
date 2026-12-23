use super::{
    extract_year, is_placeholder_image_url, pick_best_match, DESKTOP_UA, ENRICH_TIMEOUT,
    SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, upgrade_https};
use crate::streaming::model::{
    EnrichedMetadata, StreamingPlatform, StreamingQuality, StreamingTrack,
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

fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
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
    let artists: Vec<String> = v
        .get("singers")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|s| s.get("name").and_then(Value::as_str).map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let album_obj = v
        .get("albums")
        .and_then(Value::as_array)
        .and_then(|a| a.first());
    let album = album_obj
        .and_then(|a| a.get("name"))
        .and_then(Value::as_str)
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
    let year = v
        .get("publishDate")
        .and_then(Value::as_str)
        .and_then(extract_year);
    Some(StreamingTrack {
        platform: StreamingPlatform::Mg,
        clean_title: clean_title(&title),
        title,
        aliases: Vec::new(),
        artists,
        artist_ids: Vec::new(),
        album,
        album_id,
        duration_ms: None,
        cover_url,
        year,
        track_number: None,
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
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(img),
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
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(img),
        year: pub_date.as_deref().and_then(extract_year),
        release_date: pub_date,
        ..Default::default()
    };
    if let Some(id) = album.get("id").and_then(Value::as_str) {
        meta.platform_ids.insert("mg".into(), id.to_string());
    }
    Some(meta)
}

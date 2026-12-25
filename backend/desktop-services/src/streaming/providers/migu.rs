use super::{
    album_query_keyword, build_album_from_meta_or_tracks, date_year_field, extract_named_list,
    extract_year, filter_tracks_by_album, filter_tracks_by_artist, is_placeholder_image_url,
    meta_to_artist_detail, parse_mmss_duration_ms, pick_best_match, quality_flac, quality_mp3,
    safe_name_hint, search_best_song_match, send_json, split_simple_artists, str_field,
    track_to_enriched_meta, u32_field, ProviderArtistDetail, DESKTOP_UA, ENRICH_TIMEOUT,
    SEARCH_TIMEOUT,
};
use crate::streaming::clean::{clean_title, upgrade_https};
use crate::streaming::genres::split_genre_string;
use crate::streaming::model::{
    EnrichedMetadata, SongAnchorHint, StreamingAlbum, StreamingPlatform, StreamingTrack,
};
use crate::streaming::song_match::is_unknown_album;
use serde_json::{json, Value};

const SEARCH_URL: &str = "https://pd.musicapp.migu.cn/MIGUM3.0/v1.0/content/search_all.do";
const SEARCH_SWITCH_SONG: &str =
    r#"{"song":1,"album":0,"singer":0,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":0}"#;
const SEARCH_SWITCH_SINGER: &str =
    r#"{"song":0,"album":0,"singer":1,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":0}"#;
const SEARCH_SWITCH_ALBUM: &str =
    r#"{"song":0,"album":1,"singer":0,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":0}"#;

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
        return parse_mmss_duration_ms(s);
    }
    let num: u64 = s.parse().ok()?;
    (num > 0).then_some(num * 1000)
}

fn last_img_url(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_array)
        .and_then(|arr| arr.last())
        .and_then(|i| i.get("img"))
        .and_then(Value::as_str)
        .map(String::from)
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
    str_field(v, &["genre", "style", "tags"])
        .map(|s| split_genre_string(&s))
        .unwrap_or_default()
}

pub fn parse_song_value(v: &Value) -> Option<StreamingTrack> {
    let copyright_id = str_field(v, &["copyrightId"]);
    let id = str_field(v, &["id"]).or_else(|| copyright_id.clone())?;
    let title = str_field(v, &["name"])?;
    let (artists, artist_ids) = v
        .get("singers")
        .and_then(Value::as_array)
        .map(|arr| extract_named_list(arr, &["name"], &["id"]))
        .unwrap_or_default();
    let album_obj = v
        .get("albums")
        .and_then(Value::as_array)
        .and_then(|a| a.first());
    let mut qualities = Vec::new();
    if let Some(rates) = v.get("rateFormats").and_then(Value::as_array) {
        for r in rates {
            match r.get("formatType").and_then(Value::as_str) {
                Some("SQ") => qualities.push(quality_flac()),
                Some("HQ") => qualities.push(quality_mp3(320)),
                _ => {}
            }
        }
    }
    let (year, release_date) = date_year_field(v, &["publishDate"]);
    let duration_ms = v
        .get("duration")
        .and_then(parse_duration_field)
        .or_else(|| v.get("length").and_then(parse_duration_field));
    Some(StreamingTrack {
        platform: StreamingPlatform::Mg,
        clean_title: clean_title(&title),
        title,
        aliases: Vec::new(),
        artists,
        artist_ids,
        album: album_obj.and_then(|a| str_field(a, &["name"])),
        album_id: album_obj.and_then(|a| str_field(a, &["id"])),
        duration_ms,
        cover_url: upgrade_https(last_img_url(v, "imgItems")),
        year,
        release_date,
        track_number: u32_field(v, &["trackNo", "songIndex", "index"]),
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
    send_json(
        client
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
            ]),
        "Migu",
    )
    .await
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
        SEARCH_SWITCH_SONG,
        page,
        limit,
        SEARCH_TIMEOUT,
    )
    .await?;
    Ok(parse_search_response(&data))
}

pub async fn enrich_artist(client: &reqwest::Client, name: &str) -> Option<EnrichedMetadata> {
    let data = migu_search(client, name, SEARCH_SWITCH_SINGER, 1, 3, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let singers = data.pointer("/singerResultData/result")?.as_array()?;
    let singer = pick_best_match(singers, name, |s| s.get("name").and_then(Value::as_str))?;
    let img = last_img_url(singer, "singerPicUrl").filter(|u| !is_placeholder_image_url(u));
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(img),
        description: str_field(singer, &["intro", "brief", "singerDesc", "summary"]),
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
    let keyword = album_query_keyword(album_name, artist_name);
    let data = migu_search(client, &keyword, SEARCH_SWITCH_ALBUM, 1, 3, ENRICH_TIMEOUT)
        .await
        .ok()?;
    let albums = data.pointer("/albumResultData/result")?.as_array()?;
    let album = pick_best_match(albums, album_name, |a| {
        a.get("name").and_then(Value::as_str)
    })?;
    let pub_date = str_field(album, &["publishDate"]);
    let artists = album
        .get("singers")
        .and_then(Value::as_array)
        .map(|arr| extract_named_list(arr, &["name"], &[]).0)
        .filter(|a| !a.is_empty())
        .unwrap_or_else(|| {
            album
                .get("singerName")
                .and_then(Value::as_str)
                .map(split_simple_artists)
                .unwrap_or_default()
        });
    let mut meta = EnrichedMetadata {
        image_url: upgrade_https(last_img_url(album, "imgItems")),
        year: pub_date.as_deref().and_then(extract_year),
        release_date: pub_date,
        album_name: str_field(album, &["name"]),
        artists,
        track_count: u32_field(album, &["songNum", "songCount"]),
        description: str_field(album, &["intro", "summary", "description"]),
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
    let hot_songs = songs_res
        .map(|(items, _)| filter_tracks_by_artist(items, name, limit))
        .unwrap_or_default();
    if meta.is_none() && hot_songs.is_empty() {
        return Ok(None);
    }
    Ok(Some(meta_to_artist_detail(
        StreamingPlatform::Mg,
        "mg",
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
        StreamingPlatform::Mg,
        album_id,
        meta.unwrap_or_default(),
        &filtered,
        Some(safe_name),
        None,
    );
    album.artist_ids.clear();
    Ok(Some((album, filtered)))
}

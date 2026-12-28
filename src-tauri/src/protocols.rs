use music_desktop_services::cover_cache::{CoverArtCache, CoverPriority};
use music_desktop_services::error::ServiceError;
use music_desktop_services::settings::SettingsStore;
use music_local_store::Store;
use parking_lot::Mutex;
use std::path::Path;
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter};
use url::Url;

pub const COVER_SCHEME: &str = "hibiki-cover";
pub const FONT_SCHEME: &str = "feishin";

pub fn parse_cover_cache_url(raw_url: &str) -> Option<(String, String)> {
    parse_cover_cache_request(raw_url).map(|(k, u, _)| (k, u))
}

pub fn parse_cover_cache_request(raw_url: &str) -> Option<(String, String, CoverPriority)> {
    let parsed = Url::parse(raw_url).ok()?;
    let is_custom = parsed.scheme() == COVER_SCHEME;
    let is_localhost = matches!(parsed.scheme(), "http" | "https")
        && parsed.host_str() == Some("hibiki-cover.localhost");
    if !is_custom && !is_localhost {
        return None;
    }

    let mut target_url: Option<String> = None;
    let mut cache_key: Option<String> = None;
    let mut priority = CoverPriority::Normal;
    for (k, v) in parsed.query_pairs() {
        if k == "u" {
            target_url = Some(v.into_owned());
        } else if k == "k" {
            cache_key = Some(v.into_owned());
        } else if k == "p" {
            priority = CoverPriority::from_query_param(Some(&v));
        }
    }

    let target = target_url?;
    if !is_cover_art_url(&target) {
        return None;
    }
    let key = cache_key
        .filter(|k| !k.is_empty())
        .unwrap_or_else(|| target.clone());
    Some((key, target, priority))
}

const TRUSTED_IMAGE_HOSTS: &[&str] = &[
    "music.126.net",
    "y.gtimg.cn",
    "y.qq.com",
    "kuwo.cn",
    "kugou.com",
    "migu.cn",
    "hdslb.com",
    "coverartarchive.org",
    "archive.org",
    "lastfm.freetls.fastly.net",
    "scdn.co",
    "spotifycdn.com",
    "qobuz.com",
    "fanart.tv",
    "theaudiodb.com",
    "dzcdn.net",
    "deezer.com",
    "mzstatic.com",
    "discogs.com",
    "wikimedia.org",
    "tidal.com",
];

fn is_trusted_image_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    TRUSTED_IMAGE_HOSTS
        .iter()
        .any(|suffix| lower == *suffix || lower.ends_with(&format!(".{suffix}")))
}

fn is_cover_art_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let path = parsed.path();
    path.ends_with("/rest/getCoverArt")
        || path.ends_with("/rest/getCoverArt.view")
        || path.contains("/api/artwork")
        || is_jellyfin_image_path(path)
        || (parsed.scheme() == "https" && parsed.host_str().is_some_and(is_trusted_image_host))
}

fn is_jellyfin_image_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let Some(idx) = lower.find("/items/") else {
        return false;
    };
    let rest = &lower[idx + "/items/".len()..];
    rest.find('/')
        .is_some_and(|slash| slash > 0 && rest[slash..].starts_with("/images/"))
}

pub fn parse_local_cover_id(raw_url: &str) -> Option<String> {
    let parsed = Url::parse(raw_url).ok()?;
    let is_custom = parsed.scheme() == COVER_SCHEME;
    let is_localhost = matches!(parsed.scheme(), "http" | "https")
        && parsed.host_str() == Some("hibiki-cover.localhost");
    if !is_custom && !is_localhost {
        return None;
    }
    let id = parsed.path().strip_prefix("/local/")?;
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    Some(id.to_string())
}

pub async fn build_cover_response(
    cache: Option<Arc<CoverArtCache>>,
    store: Option<Arc<Mutex<Option<Store>>>>,
    method: &str,
    request_url: &str,
) -> Response<Vec<u8>> {
    if method.eq_ignore_ascii_case("OPTIONS") {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
            .header("Cross-Origin-Resource-Policy", "cross-origin")
            .body(Vec::new())
            .expect("preflight response");
    }
    if let Some(cover_id) = parse_local_cover_id(request_url) {
        return build_local_cover_response(store, cover_id).await;
    }
    let Some((cache_key, target_url, priority)) = parse_cover_cache_request(request_url) else {
        return plain_response(StatusCode::BAD_REQUEST, "Invalid cover cache URL");
    };
    let Some(cache) = cache else {
        return plain_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "Cover art cache unavailable",
        );
    };

    match cache
        .get_cover_with_priority(&cache_key, &target_url, priority)
        .await
    {
        Ok(entry) => Response::builder()
            .status(StatusCode::OK)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header("Cross-Origin-Resource-Policy", "cross-origin")
            .header(header::CACHE_CONTROL, "private, max-age=300")
            .header(header::CONTENT_TYPE, entry.content_type)
            .body(entry.bytes)
            .unwrap_or_else(|_| {
                plain_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error")
            }),
        Err(ServiceError::UpstreamStatus { status, message }) => {
            let code = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
            plain_response(code, &message)
        }
        Err(err) => plain_response(StatusCode::BAD_GATEWAY, &err.to_string()),
    }
}

async fn build_local_cover_response(
    store: Option<Arc<Mutex<Option<Store>>>>,
    cover_id: String,
) -> Response<Vec<u8>> {
    let Some(store) = store else {
        return plain_response(StatusCode::SERVICE_UNAVAILABLE, "Local store unavailable");
    };
    let lookup = tokio::task::spawn_blocking(move || {
        let guard = store.lock();
        let db = guard.as_ref()?;
        db.local_cover(&cover_id).ok().flatten()
    })
    .await;
    match lookup {
        Ok(Some((content_type, bytes))) => Response::builder()
            .status(StatusCode::OK)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header("Cross-Origin-Resource-Policy", "cross-origin")
            .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(header::CONTENT_TYPE, content_type)
            .body(bytes)
            .unwrap_or_else(|_| {
                plain_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error")
            }),
        _ => plain_response(StatusCode::NOT_FOUND, "Local cover not found"),
    }
}

pub fn detect_font_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 4 {
        let four = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
        match four {
            0x4f54_544f => return Some("font/otf"),
            0x774f_4632 => return Some("font/woff2"),
            0x774f_4646 => return Some("font/woff"),
            _ => {}
        }
    }
    if bytes.len() >= 5 {
        let five = ((bytes[0] as u64) << 32)
            | ((bytes[1] as u64) << 24)
            | ((bytes[2] as u64) << 16)
            | ((bytes[3] as u64) << 8)
            | (bytes[4] as u64);
        if five == 0x00_01_00_00_00 {
            return Some("font/ttf");
        }
    }
    None
}

const MAX_FONT_BYTES: u64 = 50 * 1024 * 1024;

fn read_validated_font_file(path: &Path) -> Result<(&'static str, Vec<u8>), StatusCode> {
    let meta = std::fs::metadata(path).map_err(|_| StatusCode::NOT_FOUND)?;
    if !meta.is_file() {
        return Err(StatusCode::FORBIDDEN);
    }
    if meta.len() > MAX_FONT_BYTES {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    let bytes = std::fs::read(path).map_err(|_| StatusCode::NOT_FOUND)?;
    let mime = detect_font_mime(&bytes).ok_or(StatusCode::FORBIDDEN)?;
    Ok((mime, bytes))
}

pub fn build_font_response(
    app: &AppHandle,
    settings: Option<Arc<SettingsStore>>,
) -> Response<Vec<u8>> {
    let file_path = settings
        .and_then(|s| s.get("local_font_path"))
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default();

    if file_path.trim().is_empty() {
        let _ = app.emit("custom-font-error", &file_path);
        return plain_response(StatusCode::FORBIDDEN, "Forbidden");
    }

    let (mime, bytes) = match read_validated_font_file(Path::new(&file_path)) {
        Ok(valid) => valid,
        Err(status) => {
            let _ = app.emit("custom-font-error", &file_path);
            let msg = status.canonical_reason().unwrap_or("Error");
            return plain_response(status, msg);
        }
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header(header::CONTENT_TYPE, mime)
        .body(bytes)
        .unwrap_or_else(|_| plain_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error"))
}

fn plain_response(status: StatusCode, body: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(body.as_bytes().to_vec())
        .expect("plain response")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_electron_and_tauri_cover_urls() {
        let target = "http://127.0.0.1:4533/rest/getCoverArt?id=al-1&size=300";
        let encoded = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("k", "al-1")
            .append_pair("u", target)
            .finish();

        let tauri_win = format!("http://hibiki-cover.localhost/cache/?{encoded}");
        assert_eq!(
            parse_cover_cache_url(&tauri_win),
            Some(("al-1".into(), target.into()))
        );

        let tauri_mac = format!("hibiki-cover://localhost/cache/?{encoded}&p=h");
        assert_eq!(
            parse_cover_cache_request(&tauri_mac),
            Some(("al-1".into(), target.into(), CoverPriority::High))
        );

        let tauri_low = format!("http://hibiki-cover.localhost/cache/?{encoded}&p=l");
        assert_eq!(
            parse_cover_cache_request(&tauri_low),
            Some(("al-1".into(), target.into(), CoverPriority::Low))
        );

        assert!(
            parse_cover_cache_url("http://hibiki-cover.localhost/cache/?u=http://evil.com/x")
                .is_none()
        );
        let bili_cover = "https://i0.hdslb.com/bfs/archive/abc.jpg";
        let bili_encoded = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("k", "bili:1")
            .append_pair("u", bili_cover)
            .finish();
        assert_eq!(
            parse_cover_cache_url(&format!(
                "http://hibiki-cover.localhost/cache/?{bili_encoded}"
            )),
            Some(("bili:1".into(), bili_cover.into()))
        );
        let fanart = "https://assets.fanart.tv/fanart/music/123/artistthumb/a.jpg";
        let fanart_encoded = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("k", fanart)
            .append_pair("u", fanart)
            .finish();
        assert_eq!(
            parse_cover_cache_url(&format!(
                "http://hibiki-cover.localhost/cache/?{fanart_encoded}"
            )),
            Some((fanart.into(), fanart.into()))
        );
        let dz = "https://e-cdns-images.dzcdn.net/images/artist/abc/500x500.jpg";
        let dz_encoded = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("k", dz)
            .append_pair("u", dz)
            .finish();
        assert_eq!(
            parse_cover_cache_url(&format!(
                "http://hibiki-cover.localhost/cache/?{dz_encoded}"
            )),
            Some((dz.into(), dz.into()))
        );
    }

    #[test]
    fn parses_local_cover_ids_across_platforms() {
        assert_eq!(
            parse_local_cover_id("http://hibiki-cover.localhost/local/cv-abcdef0123456789"),
            Some("cv-abcdef0123456789".into())
        );
        assert_eq!(
            parse_local_cover_id("hibiki-cover://localhost/local/cv-12345_abc"),
            Some("cv-12345_abc".into())
        );
        assert!(
            parse_local_cover_id("http://hibiki-cover.localhost/local/../../etc/passwd").is_none()
        );
        assert!(parse_local_cover_id("http://evil.com/local/cv-123").is_none());
    }

    #[test]
    fn validates_four_and_five_byte_font_magic_numbers() {
        assert_eq!(detect_font_mime(b"OTTO\x00\x01"), Some("font/otf"));
        assert_eq!(detect_font_mime(b"wOF2\x00\x01"), Some("font/woff2"));
        assert_eq!(detect_font_mime(b"wOFF\x00\x01"), Some("font/woff"));
        assert_eq!(
            detect_font_mime(&[0x00, 0x01, 0x00, 0x00, 0x00, 0x0f]),
            Some("font/ttf")
        );
        assert_eq!(detect_font_mime(b"<html>not a font</html>"), None);
    }

    #[test]
    fn rejects_non_files_and_oversized_fonts() {
        let dir = std::env::temp_dir().join(format!("hibiki-font-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        assert_eq!(read_validated_font_file(&dir), Err(StatusCode::FORBIDDEN));

        let oversized = dir.join("huge.woff2");
        let file = std::fs::File::create(&oversized).unwrap();
        file.set_len(MAX_FONT_BYTES + 1).unwrap();
        assert_eq!(
            read_validated_font_file(&oversized),
            Err(StatusCode::PAYLOAD_TOO_LARGE)
        );

        let valid = dir.join("ok.woff2");
        std::fs::write(&valid, b"wOF2\x00\x01\x02").unwrap();
        assert_eq!(
            read_validated_font_file(&valid),
            Ok(("font/woff2", b"wOF2\x00\x01\x02".to_vec()))
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}

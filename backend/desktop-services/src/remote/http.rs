use super::protocol::REMOTE_MANIFEST_JSON;
use super::ws::handle_ws;
use super::{ClientTx, RemoteState};
use axum::extract::ws::{Message, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use flate2::write::{GzEncoder, ZlibEncoder};
use flate2::Compression;
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

const REMOTE_PROXY_TIMEOUT_SECS: u64 = 10;
const REMOTE_PROXY_MAX_BYTES: usize = 20 * 1024 * 1024;

pub(super) async fn handle_http_or_ws(
    State(state): State<Arc<RemoteState>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    ws: Result<WebSocketUpgrade, axum::extract::ws::rejection::WebSocketUpgradeRejection>,
) -> Response {
    if let Ok(upgrade) = ws {
        return upgrade.on_upgrade(move |socket| handle_ws(state, socket));
    }
    if !authorize_http(&state, &headers) {
        return (
            StatusCode::UNAUTHORIZED,
            [(header::WWW_AUTHENTICATE, r#"Basic realm="401""#)],
            "Authorization required",
        )
            .into_response();
    }
    let path = uri.path();
    match path {
        "/credentials" => {
            let auth = headers
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            (StatusCode::OK, [(header::CONTENT_TYPE, "text/plain")], auth).into_response()
        }
        "/manifest.json" => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "application/json")],
            REMOTE_MANIFEST_JSON,
        )
            .into_response(),
        "/" => serve_static(&state, &headers, "index.html", "text/html; charset=UTF-8").await,
        "/favicon.ico" => serve_static(&state, &headers, "favicon.ico", "image/x-icon").await,
        "/remote.css" => serve_static(&state, &headers, "remote.css", "text/css").await,
        "/remote.js" => serve_static(&state, &headers, "remote.js", "application/javascript").await,
        other if other.starts_with("/worker.js") => {
            serve_static(&state, &headers, "worker.js", "application/javascript").await
        }
        _ if method == Method::GET || method == Method::HEAD => {
            serve_static(&state, &headers, "index.html", "text/html; charset=UTF-8").await
        }
        _ => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}

async fn serve_static(
    state: &RemoteState,
    headers: &HeaderMap,
    filename: &str,
    content_type: &'static str,
) -> Response {
    let dir = PathBuf::from(state.config.lock().static_dir.clone());
    let path = dir.join(filename);
    let Ok(meta) = tokio::fs::metadata(&path).await else {
        return (StatusCode::NOT_FOUND, "File not found").into_response();
    };
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis());
    let etag = format!("\"{mtime_ms}\"");
    if let Some(inm) = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
    {
        if inm
            .split(',')
            .any(|part| part.trim().trim_matches('"') == mtime_ms.to_string())
        {
            return (
                StatusCode::NOT_MODIFIED,
                [
                    (header::CONTENT_TYPE, content_type.to_string()),
                    (header::ETAG, etag),
                    (header::CACHE_CONTROL, "public".to_string()),
                ],
            )
                .into_response();
        }
    }
    let Ok(raw) = tokio::fs::read(&path).await else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to read asset").into_response();
    };
    let accept = headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let (body, encoding) = compress_asset(&raw, accept);
    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(header::CONTENT_TYPE, content_type.parse().unwrap());
    resp_headers.insert(header::ETAG, etag.parse().unwrap());
    resp_headers.insert(header::CACHE_CONTROL, "public".parse().unwrap());
    if let Some(enc) = encoding {
        resp_headers.insert(header::CONTENT_ENCODING, enc.parse().unwrap());
    }
    (StatusCode::OK, resp_headers, body).into_response()
}

fn compress_asset(raw: &[u8], accept: &str) -> (Vec<u8>, Option<&'static str>) {
    if accept.contains("gzip") {
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        if enc.write_all(raw).is_ok() {
            if let Ok(done) = enc.finish() {
                return (done, Some("gzip"));
            }
        }
    } else if accept.contains("deflate") {
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        if enc.write_all(raw).is_ok() {
            if let Ok(done) = enc.finish() {
                return (done, Some("deflate"));
            }
        }
    }
    (raw.to_vec(), None)
}

fn authorize_http(state: &RemoteState, headers: &HeaderMap) -> bool {
    let cfg = state.config.lock();
    if cfg.username.is_empty() && cfg.password.is_empty() {
        return true;
    }
    let auth_header = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());
    verify_basic_header(auth_header, &cfg.username, &cfg.password)
}

pub fn verify_basic_header(header_val: Option<&str>, username: &str, password: &str) -> bool {
    let Some(raw) = header_val else {
        return false;
    };
    let mut parts = raw.split_whitespace();
    let Some(scheme) = parts.next() else {
        return false;
    };
    let Some(token) = parts.next() else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("basic") {
        return false;
    }
    let Ok(bytes) = BASE64.decode(token) else {
        return false;
    };
    let Ok(decoded) = String::from_utf8(bytes) else {
        return false;
    };
    let Some((u, p)) = decoded.split_once(':') else {
        return false;
    };
    constant_time_eq_str(u, username) && constant_time_eq_str(p, password)
}

fn constant_time_eq_str(a: &str, b: &str) -> bool {
    let ha = Sha256::digest(a.as_bytes());
    let hb = Sha256::digest(b.as_bytes());
    let mut diff = 0u8;
    for (x, y) in ha.iter().zip(hb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub(super) fn handle_proxy_request(state: &RemoteState, tx: ClientTx) {
    static SIZE_RE: OnceLock<Regex> = OnceLock::new();
    let re = SIZE_RE.get_or_init(|| Regex::new(r"&(size|width|height)=\d+").expect("size re"));
    let url = state
        .current_state
        .lock()
        .get("song")
        .and_then(|s| s.get("imageUrl"))
        .and_then(Value::as_str)
        .map(|raw| re.replace_all(raw, "").into_owned());
    let Some(target) = url.filter(|u| u.starts_with("http://") || u.starts_with("https://")) else {
        return;
    };
    let ignore_ssl = state.config.lock().ignore_ssl;
    tokio::spawn(async move {
        let client = reqwest::Client::builder()
            .danger_accept_invalid_certs(ignore_ssl)
            .timeout(Duration::from_secs(REMOTE_PROXY_TIMEOUT_SECS))
            .build();
        let Ok(client) = client else {
            return;
        };
        match client.get(&target).send().await {
            Ok(resp) => match resp.bytes().await {
                Ok(bytes) if bytes.len() <= REMOTE_PROXY_MAX_BYTES => {
                    let msg = json!({ "data": BASE64.encode(bytes), "event": "proxy" });
                    let _ = tx.send(Message::Text(msg.to_string().into()));
                }
                Ok(_) => {
                    let msg = json!({ "data": "Cover exceeds size limit", "event": "error" });
                    let _ = tx.send(Message::Text(msg.to_string().into()));
                }
                Err(err) => {
                    let msg = json!({ "data": err.to_string(), "event": "error" });
                    let _ = tx.send(Message::Text(msg.to_string().into()));
                }
            },
            Err(err) => {
                let msg = json!({ "data": err.to_string(), "event": "error" });
                let _ = tx.send(Message::Text(msg.to_string().into()));
            }
        }
    });
}

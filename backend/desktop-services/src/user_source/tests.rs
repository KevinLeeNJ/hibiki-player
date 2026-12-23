use super::crypto::{
    aes_encrypt, md5_hex, random_bytes, validate_external_url, zlib_deflate, zlib_inflate,
};
use super::header::{filter_inited_sources, parse_script_header, quality_fallback_chain};
use super::sandbox::SandboxHandle;
use super::UserSourceService;
use music_local_store::Store;
use parking_lot::Mutex;
use serde_json::json;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

fn start_mock_http_server() -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
    let addr = listener.local_addr().expect("local addr");
    let handle = thread::spawn(move || {
        for stream in listener.incoming().take(4).flatten() {
            let mut s = stream;
            let mut buf = [0u8; 2048];
            let n = s.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let first_line = req.lines().next().unwrap_or("");
            let body = if first_line.contains("q=320k") {
                format!(r#"{{"url":"http://{addr}/audio/track-320.mp3"}}"#)
            } else {
                r#"{"error":"quality unavailable"}"#.to_string()
            };
            let status = if first_line.contains("q=320k") {
                "200 OK"
            } else {
                "404 Not Found"
            };
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = s.write_all(resp.as_bytes());
        }
    });
    (format!("http://{addr}"), handle)
}

#[test]
fn parses_header_and_filters_whitelists() {
    let script = r#"
    /*!
     * @name Demo Source
     * @description Test LX v2 script
     * @version 1.2.3
     * @author Tester
     * @homepage https://example.com
     */
    "#;
    let meta = parse_script_header(script);
    assert_eq!(meta.name, "Demo Source");
    assert_eq!(meta.version, "1.2.3");
    assert_eq!(meta.author, "Tester");

    let filtered = filter_inited_sources(&json!({
        "sources": {
            "wy": { "qualitys": ["128k", "320k", "atmos"] },
            "evil": { "qualitys": ["128k"] },
            "tx": { "qualitys": ["flac", "flac24bit"] }
        }
    }));
    assert_eq!(filtered.len(), 2);
    assert_eq!(filtered["wy"], vec!["128k", "320k"]);
    assert_eq!(filtered["tx"], vec!["flac", "flac24bit"]);
    assert_eq!(
        quality_fallback_chain("flac", &filtered["wy"]),
        vec!["320k", "128k"]
    );
}

#[test]
fn crypto_helpers_and_ssrf_guard() {
    assert_eq!(md5_hex(b"hello"), "5d41402abc4b2a76b9719d911017c592");
    let ct = aes_encrypt(
        b"hello world",
        "aes-128-cbc",
        b"0123456789abcdef",
        b"abcdef0123456789",
    )
    .expect("cbc encrypt");
    assert_eq!(ct.len(), 16);
    let ecb_ct =
        aes_encrypt(b"hello world", "aes-128-ecb", b"0123456789abcdef", &[]).expect("ecb encrypt");
    assert_eq!(ecb_ct.len(), 16);
    assert_eq!(random_bytes(24).len(), 24);

    let compressed = zlib_deflate(b"hibiki-lx-test").expect("deflate");
    let inflated = zlib_inflate(&compressed).expect("inflate");
    assert_eq!(inflated, b"hibiki-lx-test");

    assert!(validate_external_url("http://127.0.0.1:8080/a.mp3", false).is_err());
    assert!(validate_external_url("http://192.168.1.5/a.mp3", false).is_err());
    assert!(validate_external_url("http://localhost/a.mp3", false).is_err());
    assert!(validate_external_url("file:///etc/passwd", false).is_err());
    assert!(validate_external_url("javascript:alert(1)", false).is_err());
    assert!(validate_external_url("https://example.com/audio.flac", false).is_ok());
}

#[test]
fn sandbox_runs_lx_v2_script_with_http_and_quality_fallback() {
    let (base_url, _server) = start_mock_http_server();
    let script = format!(
        r#"/*
 * @name Mock LX
 * @version 2.0.0
 */
const {{ EVENT_NAMES, on, send, request, utils }} = globalThis.lx;
on(EVENT_NAMES.request, ({{ source, action, info }}) => {{
    if (action !== 'musicUrl') return Promise.reject(new Error('unsupported'));
    const sig = utils.crypto.md5(source + ':' + info.musicInfo.songmid);
    return new Promise((resolve, reject) => {{
        request('{base_url}/url?q=' + info.type + '&s=' + sig, {{ method: 'GET' }}, (err, resp, body) => {{
            if (err) return reject(err);
            if (resp.statusCode !== 200 || !body.url) return reject(new Error('not found'));
            resolve(body.url);
        }});
    }});
}});
send(EVENT_NAMES.inited, {{
    sources: {{
        wy: {{ type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] }}
    }}
}});
"#
    );
    let dir = tempfile::tempdir().expect("tempdir");
    let store = Store::open(&dir.path().join("lx.sqlite")).expect("open store");
    let service = UserSourceService::with_network_policy(Arc::new(Mutex::new(Some(store))), true);

    let saved = service
        .import_script(&script, true)
        .expect("import & activate");
    assert!(saved.active);
    let status = service.status();
    assert!(status.initialized);
    assert_eq!(status.sources["wy"], vec!["128k", "320k", "flac"]);

    let resolved = service
        .resolve_music_url("wy", "flac", json!({ "songmid": "12345" }))
        .expect("resolve with fallback from flac -> 320k");
    assert_eq!(resolved.quality, "320k");
    assert_eq!(resolved.url, format!("{base_url}/audio/track-320.mp3"));
}

#[test]
fn sandbox_interrupts_infinite_loop() {
    let meta = parse_script_header("/* @name Loop */");
    let err = SandboxHandle::spawn(
        "while (true) {}".into(),
        meta,
        false,
        false,
        Duration::from_millis(120),
    )
    .err()
    .expect("infinite loop should fail");
    assert!(
        err.to_lowercase().contains("interrupt") || err.to_lowercase().contains("time"),
        "unexpected error: {err}"
    );
}

#[test]
fn restores_source_capabilities_before_the_first_play_request() {
    let dir = tempfile::tempdir().expect("tempdir");
    let store = Store::open(&dir.path().join("source.sqlite")).expect("open store");
    let shared = Arc::new(Mutex::new(Some(store)));
    let script = r#"
        const { EVENT_NAMES, on, send } = globalThis.lx;
        on(EVENT_NAMES.request, ({info}) => Promise.resolve('https://example.org/' + info.musicInfo.songmid));
        send(EVENT_NAMES.inited, { sources: {
            tx: { type: 'music', actions: ['musicUrl'], qualitys: ['320k'] }
        }});
    "#;
    let saved = UserSourceService::new(shared.clone())
        .import_script(script, true)
        .unwrap();
    let restored = UserSourceService::new(shared);
    let status = restored.active_status().unwrap();
    assert_eq!(status.active_id.as_ref(), Some(&saved.id));
    assert_eq!(status.sources["tx"], vec!["320k"]);
    let resolved = restored
        .resolve_music_url("tx", "flac", json!({"songmid": "mid"}))
        .unwrap();
    assert_eq!(resolved.url, "https://example.org/mid");
    restored.activate(None).unwrap();
    assert!(!restored.active_status().unwrap().initialized);
}

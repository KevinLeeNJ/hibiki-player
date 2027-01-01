use super::*;
use axum::http::HeaderMap;
use axum::{routing::get, Router};
use std::sync::atomic::AtomicUsize;

#[test]
fn binary_record_roundtrip_matches_hbc1_format() {
    let entry = CachedCoverEntry {
        bytes: vec![137, 80, 78, 71],
        content_type: "image/png".into(),
    };
    let encoded = encode_cache_record(&entry).unwrap();
    assert_eq!(&encoded[0..4], b"HBC1");
    assert_eq!(encoded[4], 9);
    assert_eq!(&encoded[5..14], b"image/png");
    assert_eq!(decode_cache_record(&encoded), Some(entry));
    assert!(decode_cache_record(b"BAD!").is_none());
}

#[tokio::test]
async fn deduplicates_inflight_and_persists_to_sqlite_without_loose_files() {
    let dir = tempfile::tempdir().unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let hits_clone = hits.clone();
    let app = Router::new().route(
        "/cover",
        get(move || {
            let hits = hits_clone.clone();
            async move {
                hits.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(25)).await;
                (
                    [("content-type", "image/png; charset=binary")],
                    vec![1u8, 2, 3, 4],
                )
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let cache = Arc::new(
        CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap(),
    );
    let url = format!("http://{addr}/cover");
    let (a, b) = tokio::join!(cache.get_cover("k1", &url), cache.get_cover("k1", &url));
    assert_eq!(a.unwrap().bytes, vec![1, 2, 3, 4]);
    assert_eq!(b.unwrap().content_type, "image/png");
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    tokio::time::sleep(Duration::from_millis(60)).await;

    let loose_cache_files = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("cache"))
        .count();
    assert_eq!(loose_cache_files, 0);
    assert!(dir.path().join("hibiki-cache.sqlite").is_file());

    let cache2 =
        CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap();
    let c = cache2.get_cover("k1", &url).await.unwrap();
    assert_eq!(c.bytes, vec![1, 2, 3, 4]);
    assert_eq!(hits.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn revalidates_with_etag_304_and_updates_on_200() {
    let dir = tempfile::tempdir().unwrap();
    let version = Arc::new(AtomicUsize::new(1));
    let v_clone = version.clone();
    let saw_inm = Arc::new(AtomicUsize::new(0));
    let inm_clone = saw_inm.clone();
    let app = Router::new().route(
        "/art",
        get(move |headers: HeaderMap| {
            let v = v_clone.load(Ordering::SeqCst);
            let inm_counter = inm_clone.clone();
            async move {
                let expected_etag = format!("\"v{v}\"");
                if let Some(inm) = headers.get("if-none-match").and_then(|h| h.to_str().ok()) {
                    inm_counter.fetch_add(1, Ordering::SeqCst);
                    if inm == expected_etag {
                        return (
                            axum::http::StatusCode::NOT_MODIFIED,
                            [
                                ("etag", expected_etag),
                                ("content-type", "image/png".into()),
                            ],
                            Vec::new(),
                        );
                    }
                }
                let body = if v == 1 {
                    vec![1u8, 1, 1, 1]
                } else {
                    vec![2u8, 2, 2, 2]
                };
                (
                    axum::http::StatusCode::OK,
                    [
                        ("etag", expected_etag),
                        ("content-type", "image/png".into()),
                    ],
                    body,
                )
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let mut opts = CoverArtCacheOptions::new(dir.path().to_path_buf(), false);
    opts.prune_interval_ms = 0;
    let cache = CoverArtCache::new(opts).unwrap();
    let url = format!("http://{addr}/art");

    let first = cache.get_cover("art-1", &url).await.unwrap();
    assert_eq!(first.bytes, vec![1, 1, 1, 1]);

    // Force checked_at far in the past so SWR triggers background revalidation.
    {
        let db = cache.db.lock();
        db.touch_checked("art-1", 1, None, None).unwrap();
    }
    cache.clear_memory();
    let hit_304 = cache.get_cover("art-1", &url).await.unwrap();
    assert_eq!(hit_304.bytes, vec![1, 1, 1, 1]);
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert_eq!(saw_inm.load(Ordering::SeqCst), 1);
    let checked_after_304 = cache
        .db
        .lock()
        .get("art-1", disk::now_millis())
        .unwrap()
        .unwrap()
        .checked_at;
    assert!(checked_after_304 > 1);

    // Bump server version and force revalidation -> 200 OK updates stored bytes.
    version.store(2, Ordering::SeqCst);
    cache
        .db
        .lock()
        .touch_checked("art-1", 1, None, None)
        .unwrap();
    cache.clear_memory();
    let stale_while_refresh = cache.get_cover("art-1", &url).await.unwrap();
    assert_eq!(stale_while_refresh.bytes, vec![1, 1, 1, 1]);
    tokio::time::sleep(Duration::from_millis(80)).await;
    let updated = cache.get_cover("art-1", &url).await.unwrap();
    assert_eq!(updated.bytes, vec![2, 2, 2, 2]);
}

#[tokio::test]
async fn forwards_only_allowlisted_auth_headers_and_caches_in_sqlite() {
    let dir = tempfile::tempdir().unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let hits_clone = hits.clone();
    let app = Router::new().route(
        "/jf-img",
        get(move |headers: HeaderMap| {
            let hits = hits_clone.clone();
            async move {
                hits.fetch_add(1, Ordering::SeqCst);
                let has_auth = headers.get("authorization").is_some();
                let has_evil = headers.get("x-evil-header").is_some();
                if !has_auth || has_evil {
                    return (
                        axum::http::StatusCode::UNAUTHORIZED,
                        [("content-type", "text/plain")],
                        Vec::new(),
                    );
                }
                (
                    axum::http::StatusCode::OK,
                    [("content-type", "image/png")],
                    vec![9u8, 8, 7, 6],
                )
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let mut opts = CoverArtCacheOptions::new(dir.path().to_path_buf(), false);
    opts.prune_interval_ms = 0;
    let cache = CoverArtCache::new(opts).unwrap();
    let url = format!("http://{addr}/jf-img");
    let mut headers = HashMap::new();
    headers.insert("Authorization".into(), "MediaBrowser Token=\"abc\"".into());
    headers.insert("X-Evil-Header".into(), "dropped".into());

    let res = cache
        .get_cover_with_headers("jf:1", &url, CoverPriority::Normal, Some(&headers))
        .await
        .unwrap();
    assert_eq!(res.bytes, vec![9, 8, 7, 6]);
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    // Subsequent read without headers hits SQLite cache directly.
    cache.clear_memory();
    let cached = cache.get_cover("jf:1", &url).await.unwrap();
    assert_eq!(cached.bytes, vec![9, 8, 7, 6]);
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    let removed = cache.delete_by_prefixes(vec!["jf:".into()]).await;
    assert_eq!(removed, 1);
    assert_eq!(cache.disk_stats().await, (0, 0));
}

#[test]
fn bypasses_proxy_for_private_and_local_hosts_only() {
    assert!(should_bypass_proxy(
        "http://192.168.1.50:4533/rest/getCoverArt"
    ));
    assert!(should_bypass_proxy("http://10.0.0.5:4533/rest/getCoverArt"));
    assert!(should_bypass_proxy(
        "http://172.16.0.10:4533/rest/getCoverArt"
    ));
    assert!(should_bypass_proxy(
        "http://100.88.1.2:4533/rest/getCoverArt"
    ));
    assert!(should_bypass_proxy(
        "http://nas.local:4533/rest/getCoverArt"
    ));
    assert!(should_bypass_proxy(
        "http://navidrome:4533/rest/getCoverArt"
    ));
    assert!(!should_bypass_proxy(
        "https://music.example.com/rest/getCoverArt"
    ));
}

#[test]
fn caches_and_forgets_direct_fallback_origins() {
    let dir = tempfile::tempdir().unwrap();
    let cache =
        CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap();
    let origin = CoverArtCache::origin_key("https://music.example.com:4533/rest/getCoverArt");
    assert_eq!(origin.as_deref(), Some("https://music.example.com:4533"));
    assert!(!cache.prefers_direct(origin.as_deref()));

    cache.remember_direct(origin.as_deref());
    assert!(cache.prefers_direct(origin.as_deref()));
    assert!(!cache.prefers_direct(Some("https://other.example.com")));

    cache.forget_direct(origin.as_deref());
    assert!(!cache.prefers_direct(origin.as_deref()));
}

#[test]
fn sniffs_common_image_magic_headers() {
    assert_eq!(
        sniff_image_content_type(&[0xff, 0xd8, 0xff, 0xe0]),
        Some("image/jpeg")
    );
    assert_eq!(
        sniff_image_content_type(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Some("image/png")
    );
    assert_eq!(
        sniff_image_content_type(b"RIFF\x00\x00\x00\x00WEBP"),
        Some("image/webp")
    );
    assert_eq!(sniff_image_content_type(b"plain text"), None);
}

#[test]
fn detects_known_cdn_placeholder_image_hashes() {
    use super::http::is_known_placeholder_bytes;

    // Non-placeholder bytes on CDN return false.
    assert!(!is_known_placeholder_bytes(
        "https://p4.music.126.net/real/avatar.jpg?param=240y240",
        b"real-image-data",
    ));
    // Oversized payloads skip hash check.
    let big = vec![0u8; 20_000];
    assert!(!is_known_placeholder_bytes(
        "https://y.gtimg.cn/music/photo_new/T001R300x300M000abc.jpg",
        &big,
    ));
}

#[tokio::test]
async fn negative_caches_upstream_failures_and_clears_on_reset() {
    let dir = tempfile::tempdir().unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let hits_clone = hits.clone();
    let app = Router::new().route(
        "/missing",
        get(move || {
            let hits = hits_clone.clone();
            async move {
                hits.fetch_add(1, Ordering::SeqCst);
                (
                    axum::http::StatusCode::NOT_FOUND,
                    [("content-type", "text/plain")],
                    "missing",
                )
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let cache =
        CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap();
    let url = format!("http://{addr}/missing");

    assert!(cache.get_cover("miss-key", &url).await.is_err());
    assert!(cache.get_cover("miss-key", &url).await.is_err());
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    cache.clear_memory();
    assert!(cache.get_cover("miss-key", &url).await.is_err());
    assert_eq!(hits.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn reuses_higher_res_cached_cover_for_thumbnail_requests() {
    let dir = tempfile::tempdir().unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let hits_clone = hits.clone();
    let app = Router::new().route(
        "/art",
        get(move || {
            let hits = hits_clone.clone();
            async move {
                hits.fetch_add(1, Ordering::SeqCst);
                ([("content-type", "image/png")], vec![7u8, 7, 7, 7])
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let mut opts = CoverArtCacheOptions::new(dir.path().to_path_buf(), false);
    opts.prune_interval_ms = 0;
    let cache = CoverArtCache::new(opts).unwrap();
    let hi_url = format!("http://{addr}/art?size=1000");
    let thumb_url = format!("http://{addr}/art?size=360");

    let hi = cache
        .get_cover("subsonic:srv::al-1:1000", &hi_url)
        .await
        .unwrap();
    assert_eq!(hi.bytes, vec![7, 7, 7, 7]);
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    // Memory hit reuses :1000 for :360.
    let thumb = cache
        .get_cover("subsonic:srv::al-1:360", &thumb_url)
        .await
        .unwrap();
    assert_eq!(thumb.bytes, vec![7, 7, 7, 7]);
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    // Disk hit also reuses :1000 after memory clear.
    cache.clear_memory();
    let thumb_disk = cache
        .get_cover("subsonic:srv::al-1:360", &thumb_url)
        .await
        .unwrap();
    assert_eq!(thumb_disk.bytes, vec![7, 7, 7, 7]);
    assert_eq!(hits.load(Ordering::SeqCst), 1);
}

#[test]
fn transient_502_504_use_short_negative_cache_ttl() {
    let dir = tempfile::tempdir().unwrap();
    let cache =
        CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap();
    let now = 1_000_000i64;
    cache.put_negative(
        "k-502",
        502,
        "bad gateway",
        now,
        TRANSIENT_NEGATIVE_CACHE_TTL_MS,
    );
    cache.put_negative("k-404", 404, "not found", now, NEGATIVE_CACHE_TTL_MS);

    assert!(cache.get_negative("k-502", now + 4_000).is_some());
    assert!(cache.get_negative("k-502", now + 6_000).is_none());
    assert!(cache.get_negative("k-404", now + 60_000).is_some());
    assert!(cache.get_negative("k-404", now + 130_000).is_none());
}

#[tokio::test]
async fn origin_router_races_and_persists_fastest_route_when_proxy_enabled() {
    let router = OriginRouter::default();
    let persisted = Arc::new(Mutex::new(HashMap::new()));
    let persisted_clone = persisted.clone();
    router.set_persist_hook(Some(Arc::new(move |map| {
        *persisted_clone.lock() = map;
    })));

    // Disabled proxy always forces direct.
    let direct_only = send_routed(
        &router,
        Some("https://music.test"),
        false,
        false,
        true,
        |choice| async move { Ok::<_, &str>(choice) },
    )
    .await
    .unwrap();
    assert_eq!(direct_only, RouteChoice::Direct);
    assert!(persisted.lock().is_empty());

    // Enabled proxy races staggered direct vs proxy and persists proxy if direct hangs.
    let chosen = send_routed(
        &router,
        Some("https://blocked.test"),
        true,
        false,
        true,
        |choice| async move {
            if choice == RouteChoice::Direct {
                tokio::time::sleep(Duration::from_millis(600)).await;
            }
            Ok::<_, &str>(choice)
        },
    )
    .await
    .unwrap();
    assert_eq!(chosen, RouteChoice::Proxy);
    assert_eq!(
        persisted.lock().get("https://blocked.test").copied(),
        Some(RouteChoice::Proxy)
    );
}

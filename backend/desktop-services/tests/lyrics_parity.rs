use music_desktop_services::cover_cache::{CoverArtCache, CoverArtCacheOptions};
use music_desktop_services::lyrics::crypto::{krc_decode, qrc_decrypt};
use music_desktop_services::lyrics::matching::{
    is_plausible_match, order_search_results, select_word_level_fallbacks, title_for_match_retry,
};
use music_desktop_services::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource,
};
use music_desktop_services::lyrics::parsers::{parse_krc, parse_lrc, parse_qrc, parse_yrc};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParityFixtures {
    langs: HashMap<String, LangFixture>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LangFixture {
    lines: Vec<FixtureLine>,
    qrc: String,
    qrc_encrypted_hex: String,
    yrc: String,
    krc: String,
    krc_encoded_base64: String,
    lrc: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FixtureLine {
    dur_ms: i64,
    start_ms: i64,
    words: Vec<FixtureWord>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FixtureWord {
    dur_ms: i64,
    start_ms: i64,
    text: String,
}

fn load_fixtures() -> ParityFixtures {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../test/shared/lyrics/__fixtures__/parity-fixtures.json");
    let raw = std::fs::read_to_string(path).expect("read shared parity fixtures");
    serde_json::from_str(&raw).expect("parse shared parity fixtures")
}

#[test]
fn decrypts_and_parses_node_generated_multilingual_fixtures_identically() {
    let fixtures = load_fixtures();
    assert_eq!(fixtures.langs.len(), 3);

    for (lang, f) in &fixtures.langs {
        // 1. Cross-implementation wire crypto parity: Rust decrypts Node-encrypted QRC & KRC.
        assert_eq!(
            qrc_decrypt(&f.qrc_encrypted_hex).unwrap(),
            f.qrc,
            "{lang} qrc"
        );
        assert_eq!(
            krc_decode(&f.krc_encoded_base64).unwrap(),
            f.krc,
            "{lang} krc"
        );

        // 2. Word-level parsers (QRC, YRC, KRC) produce identical timestamps and word cues.
        for (kind, parsed) in [
            ("qrc", parse_qrc(&f.qrc, None, None)),
            ("yrc", parse_yrc(&f.yrc, None, None)),
            ("krc", parse_krc(&f.krc, None, None)),
        ] {
            assert_eq!(parsed.lines.len(), f.lines.len(), "{lang} {kind} len");
            for (actual, expected) in parsed.lines.iter().zip(f.lines.iter()) {
                let expected_text: String =
                    expected.words.iter().map(|w| w.text.as_str()).collect();
                assert_eq!(actual.start_ms, expected.start_ms, "{lang} {kind} startMs");
                assert_eq!(actual.text, expected_text, "{lang} {kind} text");
                let cues = actual.cue_lines.as_ref().expect("word cueLines");
                assert_eq!(cues.len(), 1);
                assert_eq!(cues[0].end_ms, expected.start_ms + expected.dur_ms);
                assert_eq!(cues[0].words.len(), expected.words.len());
                for (w_actual, w_exp) in cues[0].words.iter().zip(expected.words.iter()) {
                    assert_eq!(w_actual.start_ms, w_exp.start_ms);
                    assert_eq!(w_actual.end_ms, w_exp.start_ms + w_exp.dur_ms);
                    assert_eq!(w_actual.text, w_exp.text);
                }
            }
        }

        // 3. Line-level LRC parser parity.
        let lrc_parsed = parse_lrc(&f.lrc, None, None);
        assert_eq!(lrc_parsed.lines.len(), f.lines.len(), "{lang} lrc len");
        for (actual, expected) in lrc_parsed.lines.iter().zip(f.lines.iter()) {
            let expected_text: String = expected.words.iter().map(|w| w.text.as_str()).collect();
            assert_eq!(actual.start_ms, expected.start_ms);
            assert_eq!(actual.text, expected_text.trim());
            assert!(actual.cue_lines.is_none());
        }
    }
}

#[test]
fn matching_and_fallback_selection_match_orchestrator_rules() {
    assert_eq!(
        title_for_match_retry("夜に駆ける (Racing into the Night)"),
        Some("夜に駆ける".into())
    );
    let params = LyricSearchQuery {
        album: Some("THE BOOK".into()),
        artist: Some("YOASOBI".into()),
        duration: Some(261.0),
        name: Some("夜に駆ける".into()),
    };
    let candidates = vec![
        InternetProviderLyricSearchResponse {
            aliases: Vec::new(),
            artist: "YOASOBI".into(),
            duration: Some(261.0),
            id: "lrclib-1".into(),
            is_sync: Some(true),
            name: "夜に駆ける".into(),
            score: None,
            source: LyricSource::LrcLib,
        },
        InternetProviderLyricSearchResponse {
            aliases: Vec::new(),
            artist: "YOASOBI".into(),
            duration: Some(262.0),
            id: "netease-1".into(),
            is_sync: None,
            name: "夜に駆ける".into(),
            score: None,
            source: LyricSource::NetEase,
        },
        InternetProviderLyricSearchResponse {
            aliases: Vec::new(),
            artist: "YOASOBI".into(),
            duration: Some(260.0),
            id: "qq-1".into(),
            is_sync: None,
            name: "夜に駆ける".into(),
            score: None,
            source: LyricSource::QqMusic,
        },
        InternetProviderLyricSearchResponse {
            aliases: Vec::new(),
            artist: "Other Artist".into(),
            duration: Some(261.0),
            id: "bad-1".into(),
            is_sync: Some(true),
            name: "Different Song".into(),
            score: None,
            source: LyricSource::Kugou,
        },
    ];
    let ranked = order_search_results(&params, &candidates);
    assert_eq!(ranked[0].source, LyricSource::LrcLib);
    assert!(is_plausible_match(&ranked[0], &params));
    assert!(!is_plausible_match(&candidates[3], &params));

    let fallbacks = select_word_level_fallbacks(&ranked[0], 0.55, &ranked);
    assert_eq!(fallbacks.len(), 2);
    assert!(fallbacks.iter().all(|c| c.source != LyricSource::LrcLib));
}

#[tokio::test]
async fn cover_cache_enforces_memory_and_disk_lru_limits() {
    let dir = tempfile::tempdir().unwrap();
    let app = axum::Router::new().route(
        "/img/{id}",
        axum::routing::get(|| async { ([("content-type", "image/png")], vec![7u8; 64]) }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let mut opts = CoverArtCacheOptions::new(dir.path().to_path_buf(), false);
    opts.max_memory_entries = 2;
    opts.max_disk_bytes = 180;
    opts.prune_interval_ms = 0;
    let cache = CoverArtCache::new(opts).unwrap();

    for i in 1..=4 {
        let key = format!("cover-{i}");
        let url = format!("http://{addr}/img/{i}");
        let entry = cache.get_cover(&key, &url).await.unwrap();
        assert_eq!(entry.bytes.len(), 64);
        tokio::time::sleep(std::time::Duration::from_millis(15)).await;
    }

    let (_, remaining) = cache.disk_stats().await;
    assert!(
        remaining <= 2,
        "expected SQLite LRU prune to <= 2 entries, got {remaining}"
    );
    let loose_files = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("cache"))
        .count();
    assert_eq!(loose_files, 0, "expected zero loose .cache files");
}

#[test]
fn timed_tracks_keep_format_specific_fallbacks_and_overlay_priority() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let embedded = STANDARD.encode(
        r#"{"content":[
        {"type":0,"lyricContent":[[],["romanized"]]},
        {"type":1,"lyricContent":[["translated"],[]]}
    ]}"#,
    );
    let raw = format!(
        "[language:{embedded}]\n[4000,500] plain\n[1000,500]<50,100,0>word\n[2000,500]<bad>"
    );
    let external = Some("[00:01]first\n[00:04]second");
    let parsed = parse_krc(&raw, external, external);
    assert_eq!(parsed.lines.len(), 2);
    let cue = &parsed.lines[0].cue_lines.as_ref().unwrap()[0];
    assert_eq!(cue.words[0].start_ms, 1050);
    assert_eq!(parsed.lines[1].text, "plain");
    assert!(parsed.lines[1].cue_lines.is_none());
    let translation = parsed.translation.unwrap();
    assert_eq!(translation[0].text, "translated");
    assert_eq!(translation[1].text, "second");
    let romanization = parsed.romanization.unwrap();
    assert_eq!(romanization[0].text, "first");
    assert_eq!(romanization[1].text, "romanized");

    for parse in [parse_yrc, parse_qrc] {
        let parsed = parse(
            "[4000,500]plain\n[1000,500](1050,100,0)word",
            external,
            None,
        );
        assert_eq!(parsed.lines.len(), 1);
        let cue = &parsed.lines[0].cue_lines.as_ref().unwrap()[0];
        assert_eq!(cue.words[0].start_ms, 1050);
        assert_eq!(parsed.translation.unwrap()[0].text, "first");
        assert!(parsed.romanization.is_none());
    }
}

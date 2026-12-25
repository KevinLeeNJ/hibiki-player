use crate::protocol::Session;
use music_local_store::{
    local_artist_id, track_artist_refs, LocalLibraryFolder, LocalTrack, TrackClassification,
};
use serde_json::{json, Value};
use tempfile::TempDir;
use tokio::sync::oneshot;

fn make_track(id: &str, title: &str, album_id: &str, artist: &str, genre: &str) -> LocalTrack {
    LocalTrack {
        id: id.into(),
        library_id: "lib-1".into(),
        folder_id: "fl-1".into(),
        path: format!("/music/{id}.flac"),
        rel_dir: String::new(),
        file_name: format!("{id}.flac"),
        mtime_ms: 1,
        size_bytes: 100,
        title: title.into(),
        sort_title: title.into(),
        album_id: album_id.into(),
        album_name: album_id.into(),
        album_sort_name: album_id.into(),
        artist_id: local_artist_id("lib-1", artist),
        artist_name: artist.into(),
        album_artist_id: local_artist_id("lib-1", artist),
        album_artist_name: artist.into(),
        artists: track_artist_refs("lib-1", artist),
        album_artists: track_artist_refs("lib-1", artist),
        genre: Some(genre.into()),
        genres: vec![genre.into()],
        year: Some(2024),
        release_date: None,
        track_number: 1,
        disc_number: 1,
        disc_subtitle: None,
        duration_ms: 180_000,
        bit_rate: 900,
        sample_rate: Some(44_100),
        bit_depth: Some(16),
        channels: Some(2),
        codec: Some("FLAC".into()),
        container: Some("flac".into()),
        bpm: Some(120),
        comment: None,
        compilation: false,
        rg_track_gain: None,
        rg_track_peak: None,
        rg_album_gain: None,
        rg_album_peak: None,
        lyrics: None,
        cover_id: Some(format!("cv-{id}")),
        created_at: 1,
        updated_at: 1,
        favorite: false,
        starred_at: None,
        rating: None,
        rated_at: None,
        play_count: 1,
        last_played_at: Some(10_000),
    }
}

fn rpc(session: &mut Session, method: &str, params: Option<Value>) -> Value {
    let (tx, rx) = oneshot::channel();
    session.handle_call(method, params, tx);
    rx.blocking_recv().expect("rpc reply").expect("rpc ok")
}

fn open_session(db_name: &str) -> (TempDir, Session) {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join(db_name);
    let mut session = Session::new();
    rpc(&mut session, "storeOpen", Some(json!({ "path": db_path })));
    rpc(
        &mut session,
        "settingsInit",
        Some(json!({ "storeDir": dir.path(), "defaults": {} })),
    );
    (dir, session)
}

#[test]
fn recommendation_rpc_endpoints_roundtrip_end_to_end() {
    let (dir, mut session) = open_session("rec.sqlite");
    {
        let shared = session.shared_store();
        let mut guard = shared.lock();
        let store = guard.as_mut().expect("store open");
        store
            .register_local_library(
                "lib-1",
                "Test",
                &[LocalLibraryFolder {
                    id: "fl-1".into(),
                    path: "/music".into(),
                    name: "Music".into(),
                }],
            )
            .expect("register");
        store
            .upsert_local_tracks_and_covers(
                &[
                    make_track("t1", "One", "a1", "Alpha", "Rock"),
                    make_track("t2", "Two", "a2", "Beta", "Synth-Pop"),
                    make_track("t3", "Three", "a3", "Gamma", "Alt Rock"),
                ],
                &[],
            )
            .expect("upsert tracks");
        store
            .upsert_track_classification(&TrackClassification {
                library_id: "lib-1".into(),
                track_id: "t1".into(),
                model_version: "clap-htsat-v1".into(),
                primary_genre: "electronic".into(),
                primary_score: 0.9,
                sub_genres: Vec::new(),
                language: Some("en".into()),
                language_source: Some("lyrics".into()),
                source: "model".into(),
                is_locked: false,
                updated_at: 100,
            })
            .expect("classify");
    }

    let songs = rpc(
        &mut session,
        "recommendSongs",
        Some(
            json!({ "libraryId": "lib-1", "profile": "related", "seedTrackIds": ["t1"], "limit": 5 }),
        ),
    );
    assert_eq!(songs["data"]["items"].as_array().unwrap().len(), 2);
    assert_eq!(songs["data"]["tracks"].as_array().unwrap().len(), 2);

    let albums = rpc(
        &mut session,
        "recommendAlbums",
        Some(
            json!({ "libraryId": "lib-1", "profile": "home_hero", "seedTrackIds": ["t1"], "limit": 5 }),
        ),
    );
    assert!(!albums["data"]["items"].as_array().unwrap().is_empty());
    assert_eq!(
        albums["data"]["items"].as_array().unwrap().len(),
        albums["data"]["albums"].as_array().unwrap().len()
    );

    let event = rpc(
        &mut session,
        "recordPlaybackEvent",
        Some(json!({
            "libraryId": "lib-1", "sessionId": "s1", "trackId": "t1",
            "playedMs": 180000, "durationMs": 180000, "eventType": "complete", "createdAt": 1000
        })),
    );
    assert_eq!(event["data"]["ok"], true);
    assert_eq!(event["data"]["retrainTriggered"], false);

    let status = rpc(
        &mut session,
        "recommendationModelStatus",
        Some(json!({ "libraryId": "lib-1" })),
    );
    assert_eq!(status["data"]["classificationCount"], 1);
    assert_eq!(status["data"]["embeddingCount"], 0);
    assert_eq!(status["data"]["model"]["state"], "missing");
    assert_eq!(status["data"]["model"]["stage"], "idle");
    assert_eq!(
        status["data"]["model"]["backend"],
        "acoustic_projection_fallback"
    );

    for payload in [
        json!({ "libraryId": "lib-1", "action": "pause" }),
        json!({ "action": "pauseDownload" }),
        json!({ "action": "cancelDownload" }),
    ] {
        assert_eq!(
            rpc(&mut session, "recommendationModelControl", Some(payload))["data"]["ok"],
            true
        );
    }

    let model_dir = dir.path().join("models").join("clap").join("clap-htsat-v1");
    std::fs::create_dir_all(&model_dir).unwrap();
    std::fs::write(model_dir.join("model.onnx"), b"stub").unwrap();
    let delete_model = rpc(
        &mut session,
        "recommendationModelControl",
        Some(json!({ "action": "deleteModel" })),
    );
    assert_eq!(delete_model["data"]["ok"], true);
    assert!(!model_dir.exists());

    let (tx, rx) = oneshot::channel();
    session.handle_call(
        "recommendationModelControl",
        Some(json!({ "action": "start" })),
        tx,
    );
    let missing_lib_err = rx.blocking_recv().expect("rpc reply").unwrap_err();
    assert!(missing_lib_err.contains("INVALID_REQUEST"));

    let after_delete = rpc(
        &mut session,
        "recommendationModelStatus",
        Some(json!({ "libraryId": "lib-1" })),
    );
    assert_eq!(after_delete["data"]["model"]["state"], "missing");
    assert_eq!(after_delete["data"]["model"]["stage"], "idle");
    assert_eq!(after_delete["data"]["model"]["downloadedBytes"], 0);
    assert_eq!(
        after_delete["data"]["model"]["backend"],
        "acoustic_projection_fallback"
    );

    let status_no_lib = rpc(&mut session, "recommendationModelStatus", None);
    assert_eq!(status_no_lib["data"]["model"]["state"], "missing");
    assert_eq!(status_no_lib["data"]["embeddingCount"], 0);

    let genres = rpc(
        &mut session,
        "recommendationGenres",
        Some(json!({ "libraryId": "lib-1" })),
    );
    let items = genres["data"]["items"].as_array().unwrap();
    // 100% classification-driven: only classified t1 appears (t2 & t3 raw tags ignored).
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["genreId"], "electronic");
    assert_eq!(items[0]["trackCount"], 1);

    // Manual override persists source='user', is_locked=true, and single primary genre.
    let set = rpc(
        &mut session,
        "recommendationSetTrackGenres",
        Some(json!({
            "libraryId": "lib-1",
            "trackIds": ["t2"],
            "primaryGenre": "j_pop"
        })),
    );
    assert_eq!(set["data"]["updated"], 1);

    let cls = rpc(
        &mut session,
        "recommendationGetClassifications",
        Some(json!({ "libraryId": "lib-1" })),
    );
    let cls_items = cls["data"]["items"].as_array().unwrap();
    assert_eq!(cls_items.len(), 2);
    let t2_cls = cls_items.iter().find(|c| c["trackId"] == "t2").unwrap();
    assert_eq!(t2_cls["primaryGenre"], "j_pop");
    assert_eq!(t2_cls["subGenres"].as_array().unwrap().len(), 0);
    assert_eq!(t2_cls["isLocked"], true);
    assert_eq!(t2_cls["source"], "user");

    let cleared = rpc(
        &mut session,
        "recommendationClearTrackGenres",
        Some(json!({ "libraryId": "lib-1", "trackIds": ["t2"] })),
    );
    assert_eq!(cleared["data"]["cleared"], 1);
}

#[test]
fn cloud_library_remote_tracks_rpc_flow() {
    let (_dir, mut session) = open_session("cloud_rec.sqlite");
    let analyze = rpc(
        &mut session,
        "recommendationAnalyzeRemoteTracks",
        Some(json!({
            "libraryId": "srv-cloud-1",
            "mode": "batch",
            "clearFirst": true,
            "tracks": [
                {
                    "trackId": "rt1", "title": "Cloud One", "artistId": "ar1",
                    "artistName": "Cloud Artist", "albumId": "alb1", "albumName": "Cloud Album 1",
                    "genres": ["Rock"], "durationMs": 200000, "playCount": 3,
                    "fingerprint": "fp1", "clipUrls": []
                },
                {
                    "trackId": "rt2", "title": "Cloud Two", "artistId": "ar2",
                    "artistName": "Other Artist", "albumId": "alb2", "albumName": "Cloud Album 2",
                    "genres": ["Electronic"], "durationMs": 180000, "playCount": 1,
                    "fingerprint": "fp2", "clipUrls": []
                }
            ]
        })),
    );
    assert_eq!(analyze["data"]["ok"], true);

    let songs = rpc(
        &mut session,
        "recommendSongs",
        Some(
            json!({ "libraryId": "srv-cloud-1", "profile": "related", "seedTrackIds": ["rt1"], "limit": 5 }),
        ),
    );
    assert_eq!(songs["data"]["items"].as_array().unwrap().len(), 1);
    assert_eq!(songs["data"]["tracks"].as_array().unwrap().len(), 1);

    let albums = rpc(
        &mut session,
        "recommendAlbums",
        Some(
            json!({ "libraryId": "srv-cloud-1", "profile": "home_hero", "seedTrackIds": ["rt1"], "limit": 5 }),
        ),
    );
    assert!(!albums["data"]["items"].as_array().unwrap().is_empty());
    assert_eq!(
        albums["data"]["items"].as_array().unwrap().len(),
        albums["data"]["albums"].as_array().unwrap().len()
    );

    let genres = rpc(
        &mut session,
        "recommendationGenres",
        Some(json!({ "libraryId": "srv-cloud-1" })),
    );
    // Remote tracks are also 100% classification-driven (0 before model analysis).
    assert_eq!(genres["data"]["items"].as_array().unwrap().len(), 0);

    let status = rpc(
        &mut session,
        "recommendationModelStatus",
        Some(json!({ "libraryId": "srv-cloud-1" })),
    );
    assert_eq!(status["data"]["embeddingCount"], 0);
    assert_eq!(status["data"]["item2vecCount"], 0);
    assert_eq!(status["data"]["classificationCount"], 0);
}

#[test]
fn resolve_genres_and_backfill_rpcs_persist_genre_v2_and_preserve_locks() {
    let (_dir, mut session) = open_session("genre-v2.sqlite");

    // Lock one track manually first.
    rpc(
        &mut session,
        "recommendationSetTrackGenres",
        Some(json!({
            "libraryId": "lib-g2",
            "trackIds": ["t-locked"],
            "primaryGenre": "jazz"
        })),
    );

    // Resolve two tracks offline (one Vocaloid, one manually locked).
    let resolved = rpc(
        &mut session,
        "recommendationResolveGenres",
        Some(json!({
            "libraryId": "lib-g2",
            "concurrent": false,
            "tracks": [
                {
                    "trackId": "t-voc",
                    "title": "ゴーストルール（幽灵法则）",
                    "artist": "DECO*27 / 初音ミク",
                    "album": "GHOST",
                    "durationMs": 210000
                },
                {
                    "trackId": "t-locked",
                    "title": "Blessing (feat. 初音ミク)",
                    "artist": "halyosy / 初音ミク"
                }
            ]
        })),
    );
    let items = resolved["data"]["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["primaryGenre"], "vocaloid");
    assert_eq!(items[1]["primaryGenre"], "jazz");
    assert_eq!(items[1]["cached"], true);

    // Starting backfill with already-up-to-date tracks queues 0 items.
    let backfill = rpc(
        &mut session,
        "recommendationStartGenreBackfill",
        Some(json!({
            "libraryId": "lib-g2",
            "tracks": [
                { "trackId": "t-voc", "title": "ゴーストルール", "artist": "DECO*27 / 初音ミク" },
                { "trackId": "t-locked", "title": "Blessing", "artist": "halyosy / 初音ミク" }
            ]
        })),
    );
    assert_eq!(backfill["data"]["ok"], true);
    assert_eq!(backfill["data"]["started"], false);
    assert_eq!(backfill["data"]["queued"], 0);

    let status = rpc(&mut session, "recommendationGenreBackfillStatus", None);
    assert_eq!(status["data"]["running"], false);
}

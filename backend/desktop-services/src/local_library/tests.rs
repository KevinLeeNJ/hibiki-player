use super::*;
use std::fs;

fn make_minimal_wav(duration_secs: u32) -> Vec<u8> {
    let sample_rate = 44_100u32;
    let frames = sample_rate * duration_secs;
    let data_len = frames * 4;
    let mut wav = Vec::with_capacity(44 + data_len as usize);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data_len).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&(sample_rate * 4).to_le_bytes());
    wav.extend_from_slice(&4u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    wav.resize(44 + data_len as usize, 0);
    wav
}

fn minimal_png() -> Vec<u8> {
    vec![
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
        0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
    ]
}

#[test]
fn scans_wav_folder_cover_sidecar_lrc_incrementally_and_prunes_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("store.sqlite3");
    let music_dir = dir.path().join("music");
    let album_dir = music_dir.join("Haru").join("Horizon");
    fs::create_dir_all(&album_dir).unwrap();

    let wav1 = album_dir.join("01 - Dawn.wav");
    fs::write(&wav1, make_minimal_wav(1)).unwrap();
    fs::write(
        album_dir.join("01 - Dawn.lrc"),
        "\u{feff}[00:00.00]Hello Local World\n[00:01.00]Second line\n",
    )
    .unwrap();
    fs::write(album_dir.join("cover.png"), minimal_png()).unwrap();

    let store = Arc::new(Mutex::new(Some(Store::open(&db_path).unwrap())));
    let svc = LocalLibraryService::new(Arc::clone(&store));
    svc.register(
        "lib-1",
        "Local Test",
        &[music_dir.to_string_lossy().to_string()],
    )
    .unwrap();
    let status = svc.scan_blocking("lib-1", false).unwrap();
    assert!(!status.scanning);
    assert_eq!(status.count, 1);

    let songs = svc
        .query("lib-1", LocalLibraryAction::GetSongs(Default::default()))
        .unwrap();
    let song_id = songs["items"][0]["id"].as_str().unwrap().to_string();
    assert!(songs["items"][0]["coverId"].is_string());
    assert!(songs["items"][0]["durationMs"].as_i64().unwrap() >= 900);

    let artist_id = &songs["items"][0]["artistId"];
    let top = serde_json::from_value(serde_json::json!({
        "action": "getTopSongs", "artistId": artist_id, "artist": "stale", "limit": 1
    }))
    .unwrap();
    assert_eq!(svc.query("lib-1", top).unwrap()["items"][0]["id"], song_id);
    let related = serde_json::from_value(serde_json::json!({
        "action": "getRelatedArtists", "id": artist_id, "limit": 10
    }))
    .unwrap();
    assert_eq!(
        svc.query("lib-1", related).unwrap()["items"],
        serde_json::json!([])
    );

    let stream = svc
        .query(
            "lib-1",
            LocalLibraryAction::GetStreamUrl {
                id: song_id.clone(),
            },
        )
        .unwrap();
    let stream_url = stream["url"].as_str().unwrap();
    assert!(stream_url.starts_with("file://"));

    let lyrics = svc
        .query("lib-1", LocalLibraryAction::GetLyrics { song_id })
        .unwrap();
    assert!(lyrics["lyrics"]
        .as_str()
        .unwrap()
        .contains("Hello Local World"));

    // Incremental rescan with no changes keeps 1 track and populates dir cache.
    let cached_before = store
        .lock()
        .as_ref()
        .unwrap()
        .local_dir_cache_list("lib-1")
        .unwrap();
    assert!(!cached_before.is_empty());
    let status2 = svc.scan_blocking("lib-1", false).unwrap();
    assert_eq!(status2.count, 1);
    let cached_after = store
        .lock()
        .as_ref()
        .unwrap()
        .local_dir_cache_list("lib-1")
        .unwrap();
    assert_eq!(cached_before, cached_after);

    // Deleting the file prunes it on next scan.
    fs::remove_file(&wav1).unwrap();
    let status3 = svc.scan_blocking("lib-1", false).unwrap();
    assert_eq!(status3.count, 0);
    let songs_after = svc
        .query("lib-1", LocalLibraryAction::GetSongs(Default::default()))
        .unwrap();
    assert_eq!(songs_after["totalRecordCount"], 0);
}

#[test]
fn incremental_scan_refreshes_cover_id_when_folder_cover_changes() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("store.sqlite3");
    let music_dir = dir.path().join("music");
    let album_dir = music_dir.join("Artist").join("Album");
    fs::create_dir_all(&album_dir).unwrap();

    fs::write(album_dir.join("01.wav"), make_minimal_wav(1)).unwrap();
    let cover_path = album_dir.join("cover.png");
    fs::write(&cover_path, minimal_png()).unwrap();

    let store = Arc::new(Mutex::new(Some(Store::open(&db_path).unwrap())));
    let svc = LocalLibraryService::new(Arc::clone(&store));
    svc.register(
        "lib-1",
        "Cover Test",
        &[music_dir.to_string_lossy().to_string()],
    )
    .unwrap();
    svc.scan_blocking("lib-1", false).unwrap();

    let before = svc
        .query("lib-1", LocalLibraryAction::GetSongs(Default::default()))
        .unwrap();
    let cover_before = before["items"][0]["coverId"].as_str().unwrap().to_string();

    // Sleep briefly so the new cover file gets a distinct mtime on filesystems with coarse timestamps.
    std::thread::sleep(std::time::Duration::from_millis(25));
    let mut updated_png = minimal_png();
    updated_png.extend_from_slice(b"extra");
    fs::write(&cover_path, updated_png).unwrap();

    svc.scan_blocking("lib-1", false).unwrap();
    let after = svc
        .query("lib-1", LocalLibraryAction::GetSongs(Default::default()))
        .unwrap();
    let cover_after = after["items"][0]["coverId"].as_str().unwrap().to_string();
    assert_ne!(cover_before, cover_after);

    // Seed a metadata enrichment entry for this artist/album and verify deletion prunes it.
    let mut guard = store.lock();
    let db = guard.as_mut().unwrap();
    db.put_metadata_cache(&music_local_store::MetadataCacheEntry {
        cache_key: "meta:v1:song:01:unknownartist:wy".into(),
        entity_type: "song".into(),
        source_platform: Some("wy".into()),
        payload_json: "{}".into(),
        status: "hit".into(),
        byte_size: 2,
        fetched_at: 1,
        accessed_at: 1,
        expires_at: i64::MAX,
    })
    .unwrap();
    drop(guard);

    fs::remove_file(album_dir.join("01.wav")).unwrap();
    svc.scan_blocking("lib-1", false).unwrap();
    assert!(store
        .lock()
        .as_ref()
        .unwrap()
        .get_metadata_cache("meta:v1:song:01:unknownartist:wy", 2)
        .unwrap()
        .is_none());
}

#[test]
fn entity_refs_split_semicolon_multi_artists() {
    let track = music_local_store::LocalTrack {
        id: "tr-1".into(),
        library_id: "lib-1".into(),
        folder_id: "fl-1".into(),
        path: "/music/test.flac".into(),
        rel_dir: String::new(),
        file_name: "test.flac".into(),
        mtime_ms: 0,
        size_bytes: 0,
        title: "Song".into(),
        sort_title: "Song".into(),
        album_id: "al-1".into(),
        album_name: "Album".into(),
        album_sort_name: "Album".into(),
        artist_id: music_local_store::local_artist_id("lib-1", "A-39"),
        artist_name: "A-39;沙包P;初音ミク".into(),
        album_artist_id: music_local_store::local_artist_id("lib-1", "A-39"),
        album_artist_name: "A-39;沙包P;初音ミク".into(),
        artists: music_local_store::track_artist_refs("lib-1", "A-39;沙包P;初音ミク"),
        album_artists: music_local_store::track_artist_refs("lib-1", "A-39;沙包P;初音ミク"),
        genre: None,
        genres: Vec::new(),
        year: None,
        release_date: None,
        track_number: 1,
        disc_number: 1,
        disc_subtitle: None,
        duration_ms: 0,
        bit_rate: 0,
        sample_rate: None,
        bit_depth: None,
        channels: None,
        codec: None,
        container: None,
        bpm: None,
        comment: None,
        compilation: false,
        rg_track_gain: None,
        rg_track_peak: None,
        rg_album_gain: None,
        rg_album_peak: None,
        lyrics: None,
        cover_id: None,
        created_at: 0,
        updated_at: 0,
        favorite: false,
        starred_at: None,
        rating: None,
        rated_at: None,
        play_count: 0,
        last_played_at: None,
    };
    let refs = crate::streaming::cleanup::build_entity_refs_for_local_tracks("lib-1", &[track]);
    let artist_names: Vec<&str> = refs
        .iter()
        .filter(|r| r.entity_type == "artist")
        .map(|r| r.name.as_str())
        .collect();
    assert_eq!(artist_names, vec!["A-39", "沙包P", "初音ミク"]);
}

#[test]
fn scan_and_backfill_genres_batch_never_modify_audio_files_on_disk() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("store.sqlite3");
    let music_dir = dir.path().join("music");
    let album_dir = music_dir.join("Artist").join("Album");
    fs::create_dir_all(&album_dir).unwrap();

    let wav_path = album_dir.join("01 - Track.wav");
    let original_bytes = make_minimal_wav(1);
    fs::write(&wav_path, &original_bytes).unwrap();
    let original_mtime = fs::metadata(&wav_path).unwrap().modified().unwrap();

    let store = Arc::new(Mutex::new(Some(Store::open(&db_path).unwrap())));
    let svc = LocalLibraryService::new(Arc::clone(&store));
    svc.register(
        "lib-1",
        "Disk Safety",
        &[music_dir.to_string_lossy().to_string()],
    )
    .unwrap();
    svc.scan_blocking("lib-1", false).unwrap();

    let songs = svc
        .query("lib-1", LocalLibraryAction::GetSongs(Default::default()))
        .unwrap();
    let song_id = songs["items"][0]["id"].as_str().unwrap().to_string();

    let res = svc
        .query(
            "lib-1",
            serde_json::from_value(serde_json::json!({
                "action": "backfillGenresBatch",
                "items": [{ "trackId": song_id, "genres": ["Electronic", "Ambient"] }]
            }))
            .unwrap(),
        )
        .unwrap();
    assert_eq!(res["updatedCount"], 1);

    let after_bytes = fs::read(&wav_path).unwrap();
    let after_mtime = fs::metadata(&wav_path).unwrap().modified().unwrap();
    assert_eq!(after_bytes, original_bytes);
    assert_eq!(after_mtime, original_mtime);
}

#[test]
fn get_similar_songs_delegates_to_recommendation_service() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("similar.sqlite3");
    let music_dir = dir.path().join("music");
    let album_dir = music_dir.join("Artist").join("Album");
    fs::create_dir_all(&album_dir).unwrap();
    fs::write(album_dir.join("01 - One.wav"), make_minimal_wav(1)).unwrap();
    fs::write(album_dir.join("02 - Two.wav"), make_minimal_wav(1)).unwrap();

    let store = Arc::new(Mutex::new(Some(Store::open(&db_path).unwrap())));
    let svc = LocalLibraryService::new(Arc::clone(&store));
    svc.register(
        "lib-1",
        "Similar Test",
        &[music_dir.to_string_lossy().to_string()],
    )
    .unwrap();
    svc.scan_blocking("lib-1", false).unwrap();

    let songs = svc
        .query("lib-1", LocalLibraryAction::GetSongs(Default::default()))
        .unwrap();
    let first_id = songs["items"][0]["id"].as_str().unwrap().to_string();
    let second_id = songs["items"][1]["id"].as_str().unwrap().to_string();

    let similar = svc
        .query(
            "lib-1",
            LocalLibraryAction::GetSimilarSongs {
                id: first_id,
                limit: 5,
            },
        )
        .unwrap();
    assert_eq!(similar["items"].as_array().unwrap().len(), 1);
    assert_eq!(similar["items"][0]["id"], second_id);

    let missing = svc
        .query(
            "lib-1",
            LocalLibraryAction::GetSimilarSongs {
                id: "missing-track".into(),
                limit: 5,
            },
        )
        .unwrap();
    assert_eq!(missing["items"], serde_json::json!([]));
}

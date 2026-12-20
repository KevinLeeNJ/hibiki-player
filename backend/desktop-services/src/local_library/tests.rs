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

    // Incremental rescan with no changes keeps 1 track.
    let status2 = svc.scan_blocking("lib-1", false).unwrap();
    assert_eq!(status2.count, 1);

    // Deleting the file prunes it on next scan.
    fs::remove_file(&wav1).unwrap();
    let status3 = svc.scan_blocking("lib-1", false).unwrap();
    assert_eq!(status3.count, 0);
    let songs_after = svc
        .query("lib-1", LocalLibraryAction::GetSongs(Default::default()))
        .unwrap();
    assert_eq!(songs_after["totalRecordCount"], 0);
}

use super::{
    assemble_clips_to_log_mel, build_remote_http_client, decode_pcm_from_bytes, default_encoder,
    fetch_remote_track_mel, ClapExtractor, ClapJobState, RemoteTrackAnalyzeInput, CLAP_FFT_SIZE,
    CLAP_HOP_LENGTH, CLAP_MEL_BINS, CLAP_TARGET_SAMPLE_RATE,
};
use crate::recommendation::index::VectorIndex;
use axum::http::StatusCode;
use axum::routing::get;
use axum::Router;
use music_local_store::Store;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::f32::consts::PI;
use std::sync::Arc;
use tokio::net::TcpListener;

/// Builds a valid mono 16-bit PCM WAV buffer with a sine wave at `freq_hz`.
fn make_wav_bytes(sample_rate: u32, duration_secs: f32, freq_hz: f32) -> Vec<u8> {
    let num_samples = (sample_rate as f32 * duration_secs) as usize;
    let data_bytes = (num_samples * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for i in 0..num_samples {
        let t = i as f32 / sample_rate as f32;
        let sample = ((2.0 * PI * freq_hz * t).sin() * 16_000.0) as i16;
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

#[test]
fn decode_and_assemble_two_clips_pads_and_truncates() {
    let wav1 = make_wav_bytes(8_000, 3.0, 440.0);
    let wav2 = make_wav_bytes(8_000, 3.0, 880.0);
    let (pcm1, sr1) = decode_pcm_from_bytes(wav1, Some("wav"), 5.5).unwrap();
    let (pcm2, sr2) = decode_pcm_from_bytes(wav2, Some("wav"), 5.5).unwrap();
    assert_eq!(sr1, 8_000);
    assert_eq!(sr2, 8_000);
    assert_eq!(pcm1.len(), 24_000);
    assert_eq!(pcm2.len(), 24_000);

    // 2 short clips (< 10s total) are padded to 10.0s before computing Log-Mel.
    let mel = assemble_clips_to_log_mel(&[vec![0.1; 48_000 * 3], vec![-0.1; 48_000 * 3]]).unwrap();
    let expected_min_frames = (48_000 * 10 - CLAP_FFT_SIZE) / CLAP_HOP_LENGTH + 1;
    assert_eq!(mel.bins, CLAP_MEL_BINS);
    assert_eq!(mel.frames, expected_min_frames);

    // 2 long clips (> 10.5s total) are truncated at 10.5s.
    let mel_long =
        assemble_clips_to_log_mel(&[vec![0.2; 48_000 * 6], vec![-0.2; 48_000 * 6]]).unwrap();
    let expected_max_frames =
        ((10.5 * f64::from(CLAP_TARGET_SAMPLE_RATE)) as usize - CLAP_FFT_SIZE) / CLAP_HOP_LENGTH
            + 1;
    assert_eq!(mel_long.frames, expected_max_frames);
}

#[tokio::test]
async fn remote_fetch_clips_fallback_and_batch_extraction() {
    let clip_a = Arc::new(make_wav_bytes(8_000, 3.5, 440.0)); // ~56 KB < 64 KB
    let clip_b = Arc::new(make_wav_bytes(8_000, 3.5, 660.0));
    let fallback_wav = Arc::new(make_wav_bytes(8_000, 5.0, 520.0));

    let a_c = Arc::clone(&clip_a);
    let b_c = Arc::clone(&clip_b);
    let fb_c = Arc::clone(&fallback_wav);

    let app = Router::new()
        .route("/clip1.wav", get(move || async move { (*a_c).clone() }))
        .route("/clip2.wav", get(move || async move { (*b_c).clone() }))
        .route("/fail.wav", get(|| async { StatusCode::NOT_FOUND }))
        .route("/stream.wav", get(move || async move { (*fb_c).clone() }));

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    let base = format!("http://{addr}");

    // 1. Verify fallback works when clip_urls fail.
    let client = build_remote_http_client().unwrap();
    let fallback_input = RemoteTrackAnalyzeInput {
        track_id: "r-fb".into(),
        title: "Fallback Song".into(),
        artist_id: "ar-1".into(),
        artist_name: "Artist".into(),
        album_id: "al-1".into(),
        album_name: "Album".into(),
        genres: vec!["Rock".into()],
        fingerprint: "fp-fb".into(),
        clip_urls: vec![format!("{base}/fail.wav")],
        fallback_stream_url: Some(format!("{base}/stream.wav")),
        headers: HashMap::new(),
        ..Default::default()
    };
    let mel = fetch_remote_track_mel(&client, &fallback_input)
        .await
        .unwrap();
    assert!(mel.frames > 100);

    // 2. Verify batch extraction with 2x5s clips + fallback + idempotency.
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Mutex::new(Some(
        Store::open(&dir.path().join("remote.sqlite")).unwrap(),
    )));
    let index = VectorIndex::new();
    let extractor = ClapExtractor::new("clap-htsat-v1", default_encoder(None));

    let clip_input = RemoteTrackAnalyzeInput {
        track_id: "r-clips".into(),
        title: "Clip Song".into(),
        artist_id: "ar-1".into(),
        artist_name: "Artist".into(),
        album_id: "al-1".into(),
        album_name: "Album".into(),
        genres: vec!["Electronic".into()],
        fingerprint: "fp-clips".into(),
        clip_urls: vec![format!("{base}/clip1.wav"), format!("{base}/clip2.wav")],
        fallback_stream_url: None,
        headers: HashMap::new(),
        ..Default::default()
    };

    let status = extractor
        .extract_remote_batch(
            Arc::clone(&store),
            "srv-1",
            &[clip_input.clone(), fallback_input.clone()],
            &index,
        )
        .await
        .unwrap();
    assert_eq!(status.state, ClapJobState::Completed);
    assert_eq!(status.processed, 2);
    assert_eq!(status.skipped, 0);
    assert_eq!(index.len(), 2);

    // Re-running with same fingerprints skips all tracks.
    let rerun = extractor
        .extract_remote_batch(
            Arc::clone(&store),
            "srv-1",
            &[clip_input.clone(), fallback_input],
            &index,
        )
        .await
        .unwrap();
    assert_eq!(rerun.state, ClapJobState::Completed);
    assert_eq!(rerun.processed, 0);
    assert_eq!(rerun.skipped, 2);

    // Single-track extraction skips when fingerprint matches and does not clobber status.
    let extracted = extractor
        .extract_remote_track(&store, "srv-1", &clip_input, &index, &client)
        .await
        .unwrap();
    assert!(!extracted);
    assert_eq!(extractor.status().skipped, 2);

    // A failing track in a batch does not abort or poison the rest of the batch.
    let broken_input = RemoteTrackAnalyzeInput {
        track_id: "r-broken".into(),
        title: "Broken".into(),
        fingerprint: "fp-broken".into(),
        clip_urls: vec![format!("{base}/fail.wav")],
        fallback_stream_url: None,
        headers: HashMap::new(),
        ..Default::default()
    };
    let good_new = RemoteTrackAnalyzeInput {
        track_id: "r-good-2".into(),
        title: "Good 2".into(),
        fingerprint: "fp-good-2".into(),
        clip_urls: vec![format!("{base}/clip1.wav"), format!("{base}/clip2.wav")],
        fallback_stream_url: None,
        headers: HashMap::new(),
        ..Default::default()
    };
    let mixed = extractor
        .extract_remote_batch(
            Arc::clone(&store),
            "srv-1",
            &[broken_input.clone(), good_new],
            &index,
        )
        .await
        .unwrap();
    assert_eq!(mixed.state, ClapJobState::Completed);
    assert_eq!(mixed.processed, 1);
    assert_eq!(mixed.failed, 1);
    assert!(mixed.last_error.is_some());

    // Failed fingerprint is skipped on automatic rerun until explicitly cleared.
    let rerun_failed = extractor
        .extract_remote_batch(
            Arc::clone(&store),
            "srv-1",
            std::slice::from_ref(&broken_input),
            &index,
        )
        .await
        .unwrap();
    assert_eq!(rerun_failed.state, ClapJobState::Completed);
    assert_eq!(rerun_failed.processed, 0);
    assert_eq!(rerun_failed.failed, 1);

    extractor.clear_failed("srv-1");
    assert!(!extractor.is_failed_fingerprint("srv-1", "r-broken", "fp-broken"));

    // Raw stream URL is preferred over transcoded clipUrls (zero ffmpeg hits).
    let clip_hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let clip_hits_c = Arc::clone(&clip_hits);
    let raw_wav = Arc::new(make_wav_bytes(8_000, 5.0, 440.0));
    let raw_app = Router::new()
        .route(
            "/transcode.mp3",
            get(move || {
                let hits = Arc::clone(&clip_hits_c);
                async move {
                    hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    StatusCode::INTERNAL_SERVER_ERROR
                }
            }),
        )
        .route("/raw.wav", get(move || async move { (*raw_wav).clone() }));
    let raw_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let raw_addr = raw_listener.local_addr().unwrap();
    let raw_server = tokio::spawn(async move {
        let _ = axum::serve(raw_listener, raw_app).await;
    });
    let raw_first_input = RemoteTrackAnalyzeInput {
        track_id: "r-raw-first".into(),
        title: "Raw First".into(),
        fingerprint: "fp-raw-first".into(),
        clip_urls: vec![format!("http://{raw_addr}/transcode.mp3")],
        fallback_stream_url: Some(format!("http://{raw_addr}/raw.wav")),
        headers: HashMap::new(),
        ..Default::default()
    };
    let mel_raw = fetch_remote_track_mel(&client, &raw_first_input)
        .await
        .unwrap();
    assert!(mel_raw.frames > 100);
    assert_eq!(clip_hits.load(std::sync::atomic::Ordering::SeqCst), 0);

    raw_server.abort();
    server.abort();
}

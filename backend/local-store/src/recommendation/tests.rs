use super::*;
use crate::Store;
use std::path::Path;

fn open_temp() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();
    (dir, store)
}

fn cosine(a: &[f32], b: &[f32]) -> f32 {
    let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let na = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let nb = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    dot / (na * nb)
}

#[test]
fn quantization_round_trip_has_low_cosine_error() {
    let raw: Vec<f32> = (0..512)
        .map(|i| ((i as f32) * 0.17).sin() + ((i as f32) * 0.03).cos())
        .collect();
    let q = quantize_i8(&raw).unwrap();
    assert_eq!(q.dim(), 512);
    let restored = dequantize_i8(&q);
    let sim = cosine(&raw, &restored);
    assert!(sim > 0.99, "cosine similarity {sim} below 0.99");
    assert!(1.0 - sim < 0.01, "cosine error {} >= 0.01", 1.0 - sim);
    assert!(quantize_i8(&[0.0; 16]).is_none());
}

#[test]
fn migration_v9_tables_exist_and_embeddings_crud_works() {
    let (_dir, mut store) = open_temp();
    let version: u32 = store
        .connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert!(version >= 9);

    let vec = quantize_i8(&[0.5, -0.25, 0.75, 0.1]).unwrap();
    let rec = TrackEmbeddingRecord {
        library_id: "lib1".into(),
        track_id: "t1".into(),
        model_version: "clap-v1".into(),
        file_fingerprint: "1024:5000".into(),
        vector: vec.clone(),
        updated_at: 100,
    };
    store.upsert_track_embedding(&rec).unwrap();
    assert_eq!(
        store.get_track_embedding("lib1", "t1", "clap-v1").unwrap(),
        Some(rec)
    );
    assert_eq!(
        store
            .track_embedding_fingerprints("lib1", "clap-v1")
            .unwrap()
            .get("t1")
            .map(String::as_str),
        Some("1024:5000")
    );

    let i2v = Item2VecEmbeddingRecord {
        library_id: "lib1".into(),
        track_id: "t1".into(),
        model_version: "i2v-v1".into(),
        vector: vec,
        updated_at: 200,
    };
    store.replace_item2vec_embeddings("lib1", &[i2v]).unwrap();
    assert_eq!(store.list_item2vec_embeddings("lib1").unwrap().len(), 1);
    store
        .delete_recommendation_data_for_tracks("lib1", &["t1".into()])
        .unwrap();
    assert!(store
        .list_track_embeddings("lib1", "clap-v1")
        .unwrap()
        .is_empty());
    assert!(store.list_item2vec_embeddings("lib1").unwrap().is_empty());
    assert!(Path::new(".").exists());
}

#[test]
fn classifications_crud_and_genre_aggregation() {
    let (_dir, mut store) = open_temp();
    let mk = |tid: &str, genre: &str, lang: Option<&str>| TrackClassification {
        library_id: "lib1".into(),
        track_id: tid.into(),
        model_version: "clap-v1".into(),
        primary_genre: genre.into(),
        primary_score: 0.82,
        sub_genres: vec![SubGenreScore {
            id: "city_pop".into(),
            score: 0.71,
        }],
        language: lang.map(str::to_string),
        language_source: lang.map(|_| "lyrics".to_string()),
        source: "model".into(),
        is_locked: false,
        updated_at: 10,
    };
    store
        .upsert_track_classifications_batch(&[
            mk("t1", "pop", Some("ja")),
            mk("t2", "pop", Some("en")),
            mk("t3", "rock", Some("en")),
        ])
        .unwrap();
    let loaded = store
        .get_track_classification("lib1", "t1")
        .unwrap()
        .unwrap();
    assert_eq!(loaded.primary_genre, "pop");
    assert_eq!(loaded.sub_genres.len(), 1);
    assert_eq!(loaded.source, "model");
    assert!(!loaded.is_locked);
    let genres = store.aggregate_classification_genres("lib1").unwrap();
    assert_eq!(
        genres,
        vec![
            GenreCount {
                genre_id: "pop".into(),
                track_count: 2,
            },
            GenreCount {
                genre_id: "rock".into(),
                track_count: 1,
            },
        ]
    );

    // Manual override sets source='user', is_locked=true and resists model overwrites & rebuild deletes.
    store
        .set_manual_track_classifications("lib1", &["t1".into()], "j_pop", Some("vocaloid"), 20)
        .unwrap();
    store
        .upsert_track_classifications_batch(&[mk("t1", "metal", Some("en"))])
        .unwrap();
    let locked = store
        .get_track_classification("lib1", "t1")
        .unwrap()
        .unwrap();
    assert_eq!(locked.primary_genre, "j_pop");
    assert_eq!(locked.sub_genres[0].id, "vocaloid");
    assert_eq!(locked.source, "user");
    assert!(locked.is_locked);

    store
        .delete_unlocked_track_classifications("lib1", &["t1".into(), "t2".into()])
        .unwrap();
    assert!(store
        .get_track_classification("lib1", "t1")
        .unwrap()
        .is_some());
    assert!(store
        .get_track_classification("lib1", "t2")
        .unwrap()
        .is_none());

    store
        .clear_manual_track_classifications("lib1", &["t1".into()])
        .unwrap();
    assert!(store
        .get_track_classification("lib1", "t1")
        .unwrap()
        .is_none());
}

#[test]
fn playback_events_stats_sequences_and_prune() {
    let (_dir, mut store) = open_temp();
    let day = 24 * 60 * 60 * 1000_i64;
    let now = 300 * day;
    let ev = |session_id, track_id, played_ms, event_type, created_at| PlaybackEventInput {
        library_id: "lib1",
        session_id,
        track_id,
        played_ms,
        duration_ms: 200_000,
        event_type,
        created_at,
    };
    store
        .append_playback_event(&ev(
            "s1",
            "a",
            200_000,
            PlaybackEventType::Complete,
            now - 10,
        ))
        .unwrap();
    store
        .append_playback_event(&ev("s1", "b", 5_000, PlaybackEventType::SkipEarly, now - 9))
        .unwrap();
    store
        .append_playback_event(&ev("s1", "b", 6_000, PlaybackEventType::SkipEarly, now - 8))
        .unwrap();
    store
        .append_playback_event(&ev("s1", "c", 190_000, PlaybackEventType::Repeat, now - 7))
        .unwrap();
    store
        .append_playback_event(&ev(
            "old",
            "z",
            100_000,
            PlaybackEventType::Complete,
            now - 200 * day,
        ))
        .unwrap();

    let removed = store.prune_playback_events("lib1", now).unwrap();
    assert_eq!(removed, 1);

    let seqs = store.playback_positive_sequences("lib1", 2).unwrap();
    assert_eq!(seqs, vec![vec!["a".to_string(), "c".to_string()]]);

    let stats = store.track_playback_stats("lib1", 0).unwrap();
    let b = stats.get("b").unwrap();
    assert_eq!(b.skip_early_count, 2);
    assert_eq!(b.recent_skip_early_streak, 2);
    assert_eq!(stats.get("a").unwrap().complete_count, 1);
    assert_eq!(stats.get("c").unwrap().repeat_count, 1);
    assert_eq!(
        store
            .count_positive_events_since("lib1", now - day)
            .unwrap(),
        2
    );
}

#[test]
fn playback_events_prunes_above_max_rows() {
    let (_dir, mut store) = open_temp();
    let tx = store.connection.transaction().unwrap();
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO playback_events (
                    library_id, session_id, track_id, played_ms, duration_ms, event_type, created_at
                 ) VALUES ('lib1', 's', 't', 1000, 1000, 'complete', ?1)",
            )
            .unwrap();
        for i in 0..(PLAYBACK_EVENT_MAX_ROWS as i64 + 5) {
            stmt.execute([1_000_000 + i]).unwrap();
        }
    }
    tx.commit().unwrap();
    let removed = store.prune_playback_events("lib1", 1_050_000).unwrap();
    assert_eq!(removed, 5);
}

#[test]
fn remote_tracks_crud_and_recommendation_fallback() {
    let (_dir, mut store) = open_temp();
    let mk = |id: &str, title: &str, album_id: &str| RemoteTrackRecord {
        library_id: "srv-1".into(),
        id: id.into(),
        title: title.into(),
        artist_id: "ar-1".into(),
        artist_name: "Artist One".into(),
        album_id: album_id.into(),
        album_name: format!("Album {album_id}"),
        genres: vec!["Electronic".into(), "Synth-Pop".into()],
        duration_ms: 210_000,
        bpm: Some(124),
        favorite: true,
        rating: Some(5),
        play_count: 7,
        last_played_at: Some(9_000),
        fingerprint: "fp-v1".into(),
        updated_at: 10_000,
    };

    store
        .upsert_remote_tracks(&[mk("r1", "Track 1", "al-1"), mk("r2", "Track 2", "al-2")])
        .unwrap();
    let listed = store.list_remote_tracks("srv-1").unwrap();
    assert_eq!(listed.len(), 2);

    // Upsert updates existing row without duplicating.
    let mut updated = mk("r1", "Track 1 Updated", "al-1");
    updated.fingerprint = "fp-v2".into();
    updated.play_count = 9;
    store.upsert_remote_tracks(&[updated]).unwrap();
    let listed = store.list_remote_tracks("srv-1").unwrap();
    assert_eq!(listed.len(), 2);
    let r1 = listed.iter().find(|t| t.id == "r1").unwrap();
    assert_eq!(r1.title, "Track 1 Updated");
    assert_eq!(r1.fingerprint, "fp-v2");
    assert_eq!(r1.play_count, 9);

    // Fallback: list_tracks_for_recommendation returns mapped remote_tracks when local_tracks is empty.
    let rec_tracks = store.list_tracks_for_recommendation("srv-1").unwrap();
    assert_eq!(rec_tracks.len(), 2);
    let mapped = rec_tracks.iter().find(|t| t.id == "r1").unwrap();
    assert_eq!(mapped.title, "Track 1 Updated");
    assert_eq!(mapped.artist_id, "ar-1");
    assert_eq!(mapped.artist_name, "Artist One");
    assert_eq!(mapped.album_id, "al-1");
    assert_eq!(mapped.genres, vec!["Electronic", "Synth-Pop"]);
    assert_eq!(mapped.bpm, Some(124));
    assert!(mapped.favorite);
    assert_eq!(mapped.rating, Some(5));
    assert_eq!(mapped.play_count, 9);
    assert_eq!(mapped.last_played_at, Some(9_000));

    // Delete works cleanly.
    let deleted = store.delete_remote_tracks("srv-1", &["r2".into()]).unwrap();
    assert_eq!(deleted, 1);
    assert_eq!(store.list_remote_tracks("srv-1").unwrap().len(), 1);
}

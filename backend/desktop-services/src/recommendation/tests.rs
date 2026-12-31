use super::*;
use crate::recommendation::clap::preprocess::{compute_log_mel, CLAP_TARGET_SAMPLE_RATE};
use music_local_store::{
    dequantize_i8, quantize_i8, PlaybackEventInput, PlaybackEventType, Store, TrackPlaybackStats,
};
use std::collections::HashMap;
use std::f32::consts::PI;
use std::sync::Arc;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const NOW_MS: i64 = 400 * DAY_MS;

fn mk_track(id: &str, album: &str, artist: &str, genre: &str) -> CandidateTrack {
    CandidateTrack {
        track_id: id.into(),
        album_id: album.into(),
        artist_id: artist.into(),
        artist_name: artist.into(),
        genre: Some(genre.into()),
        genres: vec![genre.into()],
        year: Some(2020),
        bpm: Some(120),
        duration_ms: 210_000,
        has_cover: true,
        favorite: false,
        rating: None,
        play_count: 5,
        last_played_at: Some(NOW_MS - 10 * DAY_MS),
        language: Some("en".into()),
        dsp_features: None,
        stats: TrackPlaybackStats::default(),
    }
}

fn cosine_f32(a: &[f32], b: &[f32]) -> f32 {
    let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let na = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let nb = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    dot / (na * nb)
}

#[test]
fn i8_quantization_and_vector_index_search_are_accurate() {
    let dim = 512;
    let seed: Vec<f32> = (0..dim).map(|i| ((i as f32) * 0.13).sin()).collect();
    let near: Vec<f32> = seed
        .iter()
        .enumerate()
        .map(|(i, &v)| v + 0.05 * ((i as f32) * 0.37).cos())
        .collect();
    let far: Vec<f32> = seed.iter().map(|&v| -v).collect();

    let q_seed = quantize_i8(&seed).unwrap();
    let restored = dequantize_i8(&q_seed);
    assert!(1.0 - cosine_f32(&seed, &restored) < 0.01);

    let index = VectorIndex::new();
    index.replace_from_pairs(
        "lib1",
        "clap-v1",
        vec![
            ("seed".into(), q_seed),
            ("near".into(), quantize_i8(&near).unwrap()),
            ("far".into(), quantize_i8(&far).unwrap()),
        ],
    );
    assert_eq!(index.len(), 3);
    let snap = index.snapshot().unwrap();
    let query = snap.dequantized("seed").unwrap();
    let q_norm = music_local_store::l2_normalize(&query).unwrap();
    let hits = snap.cosine_search(
        &q_norm,
        2,
        Some(&["seed".to_string()].into_iter().collect()),
    );
    assert_eq!(hits[0].0, "near");
    assert!(hits[0].1 > 0.95);
    assert_eq!(hits[1].0, "far");
    assert!(hits[1].1 < -0.95);

    index.unload();
    assert!(!index.is_loaded());
    assert_eq!(index.len(), 0);
}

#[test]
fn missing_vectors_renormalize_weights_and_use_dsp_fallback() {
    let mut seed = mk_track("s", "alb_s", "art_s", "pop");
    seed.dsp_features = Some(DspAudioFeatures {
        energy: 0.8,
        brightness: 0.7,
        dynamic_range: 0.5,
        danceability: 0.9,
    });
    let mut close_dsp = mk_track("c1", "alb_1", "art_1", "pop");
    close_dsp.dsp_features = Some(DspAudioFeatures {
        energy: 0.78,
        brightness: 0.68,
        dynamic_range: 0.52,
        danceability: 0.88,
    });
    let mut far_dsp = mk_track("c2", "alb_2", "art_2", "pop");
    far_dsp.dsp_features = Some(DspAudioFeatures {
        energy: 0.1,
        brightness: 0.1,
        dynamic_range: 0.9,
        danceability: 0.1,
    });

    let svc = RecommendationService::default();
    let req = RecommendRequest {
        library_id: "lib1".into(),
        profile: RecommendProfile::Related,
        seed_track_ids: vec!["s".into()],
        exclude_track_ids: vec![],
        genre_filter: vec![],
        language_filter: vec![],
        limit: 5,
        overrides: None,
        only_similar: false,
        now_ms: Some(NOW_MS),
    };
    let out = svc.recommend_songs(&req, &[seed, close_dsp, far_dsp], &HashMap::new());
    assert_eq!(out.len(), 2);
    assert_eq!(out[0].track_id, "c1");
    assert!(out[0].score > out[1].score);
    assert!(out[0].reasons.contains(&RecommendDebugReason::FallbackDsp));
    assert!(out[0].reasons.contains(&RecommendDebugReason::Meta));
    assert!(!out[0].reasons.contains(&RecommendDebugReason::Item2vec));
}

#[test]
fn mmr_anti_clustering_and_artist_cooldown_diversify_results() {
    let clap = Arc::new(VectorIndex::new());
    clap.replace_from_pairs(
        "lib1",
        "clap-v1",
        vec![
            ("seed".into(), quantize_i8(&[1.0, 0.0, 0.0, 0.0]).unwrap()),
            ("dup1".into(), quantize_i8(&[0.99, 0.1, 0.0, 0.0]).unwrap()),
            ("dup2".into(), quantize_i8(&[0.99, 0.11, 0.0, 0.0]).unwrap()),
            ("div1".into(), quantize_i8(&[0.92, 0.0, 0.39, 0.0]).unwrap()),
            ("div2".into(), quantize_i8(&[0.88, 0.0, 0.0, 0.47]).unwrap()),
        ],
    );
    let svc = RecommendationService::new(clap, Arc::new(VectorIndex::new()), "clap-v1");
    let candidates = vec![
        mk_track("seed", "alb0", "art0", "pop"),
        mk_track("dup1", "alb1", "art1", "pop"),
        mk_track("dup2", "alb1", "art1", "pop"),
        mk_track("div1", "alb2", "art2", "pop"),
        mk_track("div2", "alb3", "art3", "pop"),
    ];
    let req = RecommendRequest {
        library_id: "lib1".into(),
        profile: RecommendProfile::AutoDj,
        seed_track_ids: vec!["seed".into()],
        exclude_track_ids: vec![],
        genre_filter: vec![],
        language_filter: vec![],
        limit: 3,
        overrides: Some(RecommendOverrides {
            mmr_lambda: Some(0.55),
            explore_ratio: Some(0.0),
            artist_cooldown: Some(2),
            max_per_album: Some(1),
            ..Default::default()
        }),
        only_similar: false,
        now_ms: Some(NOW_MS),
    };
    let out = svc.recommend_songs(&req, &candidates, &HashMap::new());
    let ids: Vec<&str> = out.iter().map(|i| i.track_id.as_str()).collect();
    assert_eq!(ids.len(), 3);
    assert!(ids.contains(&"dup1"));
    assert!(
        !ids.contains(&"dup2"),
        "duplicate album/artist must be capped"
    );
    assert!(ids.contains(&"div1") && ids.contains(&"div2"));
}

#[test]
fn rediscovery_boost_favors_old_favorites_over_recent_or_unrated() {
    let seed = mk_track("seed", "alb0", "art0", "pop");
    let mut old_fav = mk_track("old_fav", "alb1", "art1", "pop");
    old_fav.favorite = true;
    old_fav.last_played_at = Some(NOW_MS - 120 * DAY_MS);

    let mut recent_fav = mk_track("recent_fav", "alb2", "art2", "pop");
    recent_fav.favorite = true;
    recent_fav.last_played_at = Some(NOW_MS - DAY_MS);

    let mut old_plain = mk_track("old_plain", "alb3", "art3", "pop");
    old_plain.play_count = 0;
    old_plain.last_played_at = Some(NOW_MS - 120 * DAY_MS);

    let svc = RecommendationService::default();
    let req = RecommendRequest {
        library_id: "lib1".into(),
        profile: RecommendProfile::HomeHero,
        seed_track_ids: vec!["seed".into()],
        exclude_track_ids: vec![],
        genre_filter: vec![],
        language_filter: vec![],
        limit: 3,
        overrides: Some(RecommendOverrides {
            explore_ratio: Some(0.0),
            ..Default::default()
        }),
        only_similar: false,
        now_ms: Some(NOW_MS),
    };
    let out = svc.recommend_songs(
        &req,
        &[seed, old_fav, recent_fav, old_plain],
        &HashMap::new(),
    );
    assert_eq!(out[0].track_id, "old_fav");
    assert!(out[0].reasons.contains(&RecommendDebugReason::Rediscovery));
    assert!(out[0].score > out[1].score);
}

#[test]
fn hero_album_aggregation_filters_coverless_and_keeps_rediscovery_quota() {
    let seed = mk_track("seed", "alb_seed", "art_seed", "pop");
    let mut no_cover = mk_track("nc", "alb_nocover", "art_nc", "pop");
    no_cover.has_cover = false;
    no_cover.favorite = true;

    let mut fresh1 = mk_track("f1", "alb_fresh1", "art_f1", "pop");
    fresh1.last_played_at = Some(NOW_MS - 10 * DAY_MS);
    let mut fresh2 = mk_track("f2", "alb_fresh2", "art_f2", "pop");
    fresh2.last_played_at = Some(NOW_MS - 10 * DAY_MS);
    let mut fresh3 = mk_track("f3", "alb_fresh3", "art_f3", "pop");
    fresh3.last_played_at = Some(NOW_MS - 10 * DAY_MS);

    let mut old1 = mk_track("o1", "alb_old1", "art_o1", "pop");
    old1.favorite = true;
    old1.last_played_at = Some(NOW_MS - 90 * DAY_MS);
    let mut old2 = mk_track("o2", "alb_old2", "art_o2", "pop");
    old2.favorite = true;
    old2.last_played_at = Some(NOW_MS - 90 * DAY_MS);

    let svc = RecommendationService::default();
    let req = RecommendRequest {
        library_id: "lib1".into(),
        profile: RecommendProfile::HomeHero,
        seed_track_ids: vec!["seed".into()],
        exclude_track_ids: vec![],
        genre_filter: vec![],
        language_filter: vec![],
        limit: 4,
        overrides: None,
        only_similar: false,
        now_ms: Some(NOW_MS),
    };
    let albums = svc.recommend_albums(
        &req,
        &[seed, no_cover, fresh1, fresh2, fresh3, old1, old2],
        &HashMap::new(),
    );
    assert_eq!(albums.len(), 4);
    assert!(albums.iter().all(|a| a.album_id != "alb_nocover"));
    let redisc_count = albums
        .iter()
        .filter(|a| a.reasons.contains(&RecommendDebugReason::Rediscovery))
        .count();
    assert!(
        redisc_count >= 1,
        "expected rediscovery quota in hero albums"
    );
}

#[test]
fn item2vec_sgns_converges_and_excludes_skip_early_from_positive_corpus() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();
    fn ev<'a>(
        session_id: &'a str,
        track_id: &'a str,
        played_ms: i64,
        event_type: PlaybackEventType,
        created_at: i64,
    ) -> PlaybackEventInput<'a> {
        PlaybackEventInput {
            library_id: "lib1",
            session_id,
            track_id,
            played_ms,
            duration_ms: 200_000,
            event_type,
            created_at,
        }
    }
    for s in 0..25 {
        let sid = format!("s{s}");
        store
            .append_playback_event(&ev(
                &sid,
                "a1",
                200_000,
                PlaybackEventType::Complete,
                NOW_MS + s,
            ))
            .unwrap();
        store
            .append_playback_event(&ev(
                &sid,
                "a2",
                200_000,
                PlaybackEventType::Complete,
                NOW_MS + s,
            ))
            .unwrap();
        store
            .append_playback_event(&ev(
                &sid,
                "a3",
                200_000,
                PlaybackEventType::Repeat,
                NOW_MS + s,
            ))
            .unwrap();
        store
            .append_playback_event(&ev(
                &sid,
                "bad",
                4_000,
                PlaybackEventType::SkipEarly,
                NOW_MS + s,
            ))
            .unwrap();
        let sb = format!("sb{s}");
        store
            .append_playback_event(&ev(
                &sb,
                "b1",
                200_000,
                PlaybackEventType::Complete,
                NOW_MS + 100 + s,
            ))
            .unwrap();
        store
            .append_playback_event(&ev(
                &sb,
                "b2",
                200_000,
                PlaybackEventType::Complete,
                NOW_MS + 100 + s,
            ))
            .unwrap();
        store
            .append_playback_event(&ev(
                &sb,
                "b3",
                200_000,
                PlaybackEventType::Complete,
                NOW_MS + 100 + s,
            ))
            .unwrap();
    }

    let trainer = Item2VecTrainer::new(Item2VecConfig {
        epochs: 30,
        learning_rate: 0.08,
        ..Default::default()
    });
    let index = VectorIndex::new();
    let summary = trainer
        .train_and_persist(&mut store, "lib1", "i2v-v1", NOW_MS, &index)
        .unwrap();
    assert_eq!(summary.dim, ITEM2VEC_SMALL_DIM);
    assert!(summary.track_count >= 6);
    let snap = index.snapshot().unwrap();
    assert!(
        snap.get("bad").is_none(),
        "skip_early track must not enter Item2Vec"
    );
    let sim_same = snap.cosine_between("a1", "a2").unwrap();
    let sim_diff = snap.cosine_between("a1", "b1").unwrap();
    assert!(
        sim_same > sim_diff + 0.15,
        "expected co-occurring cosine ({sim_same}) > unrelated ({sim_diff})"
    );
    assert!(should_retrain(false, 0, false, 0, 100, 0));
    assert!(!should_retrain(false, 0, false, 0, 50, 2));
    assert!(should_retrain(true, 50, false, 0, 200, 0));
    assert!(should_retrain(
        true,
        0,
        true,
        ITEM2VEC_PLAYLIST_COOLDOWN_MS + 1,
        200,
        1
    ));
    assert!(!should_retrain(true, 0, true, 1000, 200, 1));
}

#[test]
fn api_language_and_taxonomy_override_work() {
    let bundle = genre_data::default_bundle();
    assert!(bundle.taxonomy.genres.len() <= 60);
    assert!(bundle.taxonomy.is_parent("pop"));
    assert_eq!(bundle.taxonomy.parent_of("city_pop"), Some("pop"));
    assert_eq!(normalize_genre_tag("Post-Rock"), Some("rock"));

    // Invalid override file gracefully falls back to embedded defaults.
    let dir = tempfile::tempdir().unwrap();
    let genre_dir = dir.path().join("genre");
    std::fs::create_dir_all(&genre_dir).unwrap();
    std::fs::write(genre_dir.join("taxonomy.json"), "{ invalid json").unwrap();
    let recovered = genre_data::load_bundle(Some(dir.path()));
    assert!(recovered.taxonomy.is_parent("pop"));

    // Explicit API language (e.g. QQ Music `lan`) takes priority over lyrics and genre inference.
    let qq_yue = resolve_api_language(Some("粤语"), None, Some("pop")).unwrap();
    assert_eq!(
        (qq_yue.language, qq_yue.source),
        (DetectedLanguage::Yue, "api")
    );
    let qq_en = resolve_api_language(Some("英语"), None, Some("mandopop")).unwrap();
    assert_eq!(
        (qq_en.language, qq_en.source),
        (DetectedLanguage::En, "api")
    );

    // Cached lyrics language refines generic `pop` cleanly (zero title/artist heuristics).
    let ja_lyrics = resolve_api_language(
        None,
        Some("[00:10.00]君の声が聴こえる夜の街を歩いていく"),
        Some("pop"),
    );
    assert_eq!(
        ja_lyrics,
        Some(LanguageDetection {
            language: DetectedLanguage::Ja,
            source: "lyrics"
        })
    );
    assert_eq!(refine_pop_with_language("pop".into(), ja_lyrics), "j_pop");
    assert_eq!(refine_pop_with_language("rock".into(), ja_lyrics), "rock");

    // Deterministic genre-to-language fallback when API and lyrics are absent.
    assert_eq!(
        resolve_api_language(None, None, Some("mandopop")),
        Some(LanguageDetection {
            language: DetectedLanguage::Zh,
            source: "genre"
        })
    );
    assert_eq!(
        resolve_api_language(None, None, Some("j_pop")),
        Some(LanguageDetection {
            language: DetectedLanguage::Ja,
            source: "genre"
        })
    );
    assert_eq!(
        resolve_api_language(None, None, Some("instrumental")),
        Some(LanguageDetection {
            language: DetectedLanguage::Instrumental,
            source: "genre"
        })
    );
    assert_eq!(resolve_api_language(None, None, Some("pop")), None);
}

#[test]
fn log_mel_and_acoustic_projection_encoder_are_deterministic() {
    let make_sine = |freq: f32| -> Vec<f32> {
        (0..(CLAP_TARGET_SAMPLE_RATE as usize))
            .map(|i| (2.0 * PI * freq * (i as f32) / (CLAP_TARGET_SAMPLE_RATE as f32)).sin() * 0.5)
            .collect()
    };
    let mel_a = compute_log_mel(&make_sine(440.0));
    let mel_a2 = compute_log_mel(&make_sine(440.0));
    let mel_b = compute_log_mel(&make_sine(4000.0));
    assert!(mel_a.frames > 50);

    let enc = AcousticProjectionEncoder::new();
    let va = enc.embed(&mel_a).unwrap();
    let va2 = enc.embed(&mel_a2).unwrap();
    let vb = enc.embed(&mel_b).unwrap();
    assert_eq!(va.len(), CLAP_EMBED_DIM);
    assert!((cosine_f32(&va, &va2) - 1.0).abs() < 1e-5);
    assert!(cosine_f32(&va, &vb) < 0.99);
}

#[test]
fn onnx_encoder_missing_model_and_mel_tensor_preparation() {
    use crate::recommendation::clap::onnx_encoder::{prepare_mel_tensor_data, OnnxClapEncoder};
    use crate::recommendation::clap::LogMelSpectrogram;
    use std::path::Path;

    let missing = Path::new("/nonexistent/clap-model.onnx");
    assert!(OnnxClapEncoder::from_file(missing, None).is_err());
    let fallback = default_encoder(Some(missing));
    assert_eq!(fallback.backend_name(), "acoustic_projection_fallback");

    // Existing model file without a valid ORT dylib must return Err (never panic/abort).
    let tmp = tempfile::tempdir().unwrap();
    let fake_model = tmp.path().join("model.onnx");
    std::fs::write(&fake_model, b"not-a-valid-onnx-model").unwrap();
    let missing_dylib = tmp.path().join("missing-ort.dylib");
    assert!(OnnxClapEncoder::from_file(&fake_model, Some(&missing_dylib)).is_err());
    let fallback_existing = default_encoder(Some(&fake_model));
    assert_eq!(
        fallback_existing.backend_name(),
        "acoustic_projection_fallback"
    );

    // 2 frames x 4 bins padded to 4 frames (4D [1, 1, 4, 4])
    let mel = LogMelSpectrogram {
        frames: 2,
        bins: 4,
        data: vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0],
    };
    let (shape4, data4) = prepare_mel_tensor_data(&mel, 4, 4);
    assert_eq!(shape4, vec![1, 1, 4, 4]);
    assert_eq!(data4.len(), 16);
    assert_eq!(&data4[0..8], &[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]);
    assert_eq!(&data4[8..16], &[0.0; 8]);

    // 4 frames center-truncated to 2 frames (3D [1, 2, 2])
    let mel_long = LogMelSpectrogram {
        frames: 4,
        bins: 2,
        data: vec![1.0, 1.0, 2.0, 2.0, 3.0, 3.0, 4.0, 4.0],
    };
    let (shape3, data3) = prepare_mel_tensor_data(&mel_long, 3, 2);
    assert_eq!(shape3, vec![1, 2, 2]);
    assert_eq!(data3, vec![2.0, 2.0, 3.0, 3.0]);
}

#[test]
fn hierarchical_genre_similarity_guardrail_and_filter_expansion_work() {
    use crate::recommendation::scoring::{
        expand_genre_filter, genre_mismatch_penalty, genre_similarity,
    };

    assert_eq!(genre_similarity("j_pop", "j_pop"), 1.0);
    assert_eq!(genre_similarity("mandopop", "cantopop"), 0.65);
    assert_eq!(genre_similarity("mandopop", "pop"), 0.65);
    assert_eq!(genre_similarity("house", "techno"), 0.65);
    assert_eq!(genre_similarity("j_pop", "anime"), 0.35);
    assert_eq!(genre_similarity("mandopop", "metal"), 0.0);

    // Parent filter expands to children; specific child filter stays exact.
    let pop_filter = expand_genre_filter(&["pop".into()]);
    assert!(pop_filter.contains("pop"));
    assert!(pop_filter.contains("mandopop"));
    assert!(pop_filter.contains("j_pop"));

    let jpop_filter = expand_genre_filter(&["j_pop".into()]);
    assert!(jpop_filter.contains("j_pop"));
    assert!(!jpop_filter.contains("mandopop"));
    assert!(!jpop_filter.contains("pop"));

    // Soft cross-genre guardrail applies in AutoDj/Related for unrelated genres, not HomeHero.
    let seed = mk_track("s1", "al1", "a1", "mandopop");
    let metal = mk_track("c1", "al2", "a2", "metal");
    let cantopop = mk_track("c2", "al3", "a3", "cantopop");
    let seeds = vec![(&seed, None, 1.0)];
    assert!(genre_mismatch_penalty(&metal, None, &seeds, RecommendProfile::AutoDj, false) > 0.0);
    assert_eq!(
        genre_mismatch_penalty(&cantopop, None, &seeds, RecommendProfile::AutoDj, false),
        0.0
    );
    assert_eq!(
        genre_mismatch_penalty(&metal, None, &seeds, RecommendProfile::HomeHero, false),
        0.0
    );
}

#[test]
fn shared_rerank_candidates_with_and_without_history() {
    let service = RecommendationService::default();
    for cold in [true, false] {
        let (now, candidates) = shared_candidates(cold);
        let req = RecommendRequest {
            library_id: "remote-1".into(),
            profile: RecommendProfile::AutoDj,
            seed_track_ids: if cold { vec![] } else { vec!["a".into()] },
            exclude_track_ids: vec![],
            genre_filter: vec![],
            language_filter: vec![],
            limit: 10,
            overrides: None,
            only_similar: false,
            now_ms: Some(now),
        };
        let out = service.recommend_songs(&req, &candidates, &HashMap::new());
        let ids: Vec<_> = out.iter().map(|item| item.track_id.as_str()).collect();
        let expected = if cold {
            ["a", "c", "d", "e", "f", "g", "h", "i", "j", "b"]
        } else {
            ["b", "c", "d", "e", "f", "g", "h", "i", "j", "k"]
        };
        assert_eq!(ids, expected);
    }
}

fn shared_candidates(cold: bool) -> (i64, Vec<CandidateTrack>) {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        now: i64,
        old_favorite: String,
        tracks: Vec<(String, String)>,
    }
    let fixture: Fixture = serde_json::from_str(include_str!(
        "../../../../test/renderer/features/recommendation/rerank-candidates.json"
    ))
    .unwrap();
    let candidates: Vec<_> = fixture
        .tracks
        .iter()
        .map(|(id, artist)| {
            let mut t = mk_track(id, id, artist, "pop");
            t.favorite = !cold && *id == fixture.old_favorite;
            t.play_count = if t.favorite { 5 } else { 0 };
            t.last_played_at = t.favorite.then_some(fixture.now - 100 * DAY_MS);
            t
        })
        .collect();
    (fixture.now, candidates)
}

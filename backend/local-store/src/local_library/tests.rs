use super::*;
use std::collections::HashSet;

struct SampleTrackSpec<'a> {
    id: &'a str,
    rel_dir: &'a str,
    title: &'a str,
    album_id: &'a str,
    album: &'a str,
    artist: &'a str,
    genre: &'a str,
    year: i64,
    track_no: i64,
    cover_id: Option<&'a str>,
}

fn sample_track(spec: SampleTrackSpec<'_>) -> LocalTrack {
    LocalTrack {
        id: spec.id.into(),
        library_id: "lib-1".into(),
        folder_id: "fl-1".into(),
        path: format!("/music/{}/{}.flac", spec.rel_dir, spec.id),
        rel_dir: spec.rel_dir.into(),
        file_name: format!("{}.flac", spec.id),
        mtime_ms: 1000,
        size_bytes: 2048,
        title: spec.title.into(),
        sort_title: spec.title.into(),
        album_id: spec.album_id.into(),
        album_name: spec.album.into(),
        album_sort_name: spec.album.into(),
        artist_id: local_artist_id("lib-1", spec.artist),
        artist_name: spec.artist.into(),
        album_artist_id: local_artist_id("lib-1", spec.artist),
        album_artist_name: spec.artist.into(),
        artists: track_artist_refs("lib-1", spec.artist),
        album_artists: track_artist_refs("lib-1", spec.artist),
        genre: Some(spec.genre.into()),
        genres: vec![spec.genre.into()],
        year: Some(spec.year),
        release_date: Some(spec.year.to_string()),
        track_number: spec.track_no,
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
        cover_id: spec.cover_id.map(String::from),
        created_at: 100 + spec.track_no,
        updated_at: 200 + spec.track_no,
        favorite: false,
        starred_at: None,
        rating: None,
        rated_at: None,
        play_count: 0,
        last_played_at: None,
    }
}

fn setup_store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("local.sqlite3")).unwrap();
    store
        .register_local_library(
            "lib-1",
            "My Local",
            &[LocalLibraryFolder {
                id: "fl-1".into(),
                path: "/music".into(),
                name: "Music".into(),
            }],
        )
        .unwrap();
    let tracks = vec![
        sample_track(SampleTrackSpec {
            id: "tr-1",
            rel_dir: "Haru/Horizon",
            title: "Dawn",
            album_id: "al-1",
            album: "Horizon",
            artist: "Haru",
            genre: "Electronic",
            year: 2024,
            track_no: 1,
            cover_id: Some("cv-1"),
        }),
        sample_track(SampleTrackSpec {
            id: "tr-2",
            rel_dir: "Haru/Horizon",
            title: "Dusk",
            album_id: "al-1",
            album: "Horizon",
            artist: "Haru",
            genre: "Electronic",
            year: 2024,
            track_no: 2,
            cover_id: Some("cv-1"),
        }),
        sample_track(SampleTrackSpec {
            id: "tr-3",
            rel_dir: "River/Field",
            title: "Brook",
            album_id: "al-2",
            album: "Field",
            artist: "River",
            genre: "Acoustic",
            year: 2021,
            track_no: 1,
            cover_id: Some("cv-2"),
        }),
    ];
    let covers = vec![
        LocalCover {
            cover_id: "cv-1".into(),
            mime_type: "image/png".into(),
            data: vec![1, 2, 3],
        },
        LocalCover {
            cover_id: "cv-2".into(),
            mime_type: "image/jpeg".into(),
            data: vec![4, 5, 6],
        },
    ];
    store
        .upsert_local_tracks_and_covers(&tracks, &covers)
        .unwrap();
    (dir, store)
}

#[test]
fn catalog_queries_filtering_and_folder_tree() {
    let (_dir, store) = setup_store();
    let albums = store
        .local_albums("lib-1", &LocalTrackPageParams::default())
        .unwrap();
    assert_eq!(albums.total_record_count, 2);

    let filtered = store
        .local_albums(
            "lib-1",
            &LocalTrackPageParams {
                min_year: Some(2023),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(filtered.items.len(), 1);
    assert_eq!(filtered.items[0].name, "Horizon");

    let detail = store.local_album_detail("lib-1", "al-1").unwrap().unwrap();
    assert_eq!(detail.songs.len(), 2);
    assert_eq!(detail.songs[0].title, "Dawn");

    let artists = store
        .local_artists("lib-1", &LocalTrackPageParams::default(), true)
        .unwrap();
    assert_eq!(artists.total_record_count, 2);

    let genres = store
        .local_genres("lib-1", &LocalTrackPageParams::default())
        .unwrap();
    // Unanalyzed tracks return zero genres (no fallback to raw file tags).
    assert_eq!(genres.total_record_count, 0);

    let root = store.local_folder_view("lib-1", "0", None).unwrap();
    assert_eq!(root.folders.len(), 1);
    let fl1 = store.local_folder_view("lib-1", "fl-1", None).unwrap();
    assert_eq!(fl1.folders.len(), 2);
    let haru_album = store
        .local_folder_view("lib-1", "fl-1::Haru/Horizon", None)
        .unwrap();
    assert_eq!(haru_album.songs.len(), 2);

    let search = store.local_search("lib-1", "horizon", 10, 10, 10).unwrap();
    assert_eq!(search.albums.len(), 1);
    assert_eq!(search.songs.len(), 2);

    assert_eq!(
        store.local_cover("cv-1").unwrap(),
        Some(("image/png".into(), vec![1, 2, 3]))
    );
}

#[test]
fn playlists_user_data_queue_and_pruning() {
    let (_dir, mut store) = setup_store();
    store
        .set_local_favorite("lib-1", "song", &["tr-1".into()], true)
        .unwrap();
    store
        .set_local_rating("lib-1", "song", &["tr-1".into()], 4)
        .unwrap();
    store.record_local_scrobble("lib-1", "tr-1", true).unwrap();
    let tr1 = store.local_song_detail("lib-1", "tr-1").unwrap().unwrap();
    assert!(tr1.favorite);
    assert_eq!(tr1.rating, Some(4));
    assert_eq!(tr1.play_count, 1);

    store
        .create_local_playlist(
            "lib-1",
            "pl-1",
            "Mix",
            Some("desc"),
            false,
            &["tr-1".into(), "tr-3".into()],
        )
        .unwrap();
    store
        .move_local_playlist_item("lib-1", "pl-1", 1, 0)
        .unwrap();
    let pl = store
        .local_playlist_detail("lib-1", "pl-1")
        .unwrap()
        .unwrap();
    assert_eq!(pl.songs[0].id, "tr-3");
    store
        .update_local_playlist("lib-1", "pl-1", Some("Mix 2"), None, Some(true))
        .unwrap();
    store
        .remove_from_local_playlist("lib-1", "pl-1", &[0], &[])
        .unwrap();
    let pl = store
        .local_playlist_detail("lib-1", "pl-1")
        .unwrap()
        .unwrap();
    assert_eq!(pl.playlist.name, "Mix 2");
    assert_eq!(pl.songs.len(), 1);

    store
        .save_local_play_queue("lib-1", &["tr-1".into(), "tr-2".into()], 1, 12_000)
        .unwrap();
    let queue = store.local_play_queue("lib-1").unwrap().unwrap();
    assert_eq!(queue.songs.len(), 2);
    assert_eq!(queue.current_index, 1);

    let keep: HashSet<String> = ["tr-1".into(), "tr-2".into()].into_iter().collect();
    let removed = store.prune_local_tracks("lib-1", &keep).unwrap();
    assert_eq!(removed, 1);
    assert_eq!(store.local_cover("cv-2").unwrap(), None);
    assert!(store.local_cover("cv-1").unwrap().is_some());

    store.delete_local_playlist("lib-1", "pl-1").unwrap();
    assert!(store.local_playlists("lib-1").unwrap().is_empty());

    store.delete_local_library("lib-1").unwrap();
    assert!(store
        .list_local_library_folders("lib-1")
        .unwrap()
        .is_empty());
    assert_eq!(store.local_cover("cv-1").unwrap(), None);
}

#[test]
fn register_is_idempotent_and_dir_cache_roundtrips() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("idempotent.sqlite3")).unwrap();
    let folders = vec![LocalLibraryFolder {
        id: "fl-1".into(),
        path: "/music".into(),
        name: "music".into(),
    }];
    assert!(store
        .register_local_library("lib-1", "Main", &folders)
        .unwrap());
    assert!(!store
        .register_local_library("lib-1", "Main", &folders)
        .unwrap());
    assert!(store
        .register_local_library("lib-1", "Renamed", &folders)
        .unwrap());

    let entries = vec![LocalDirCacheEntry {
        folder_id: "fl-1".into(),
        dir_path: "/music/rock".into(),
        mtime_ms: 1234,
        file_count: 5,
        scanned_at: 2000,
    }];
    store.replace_local_dir_cache("lib-1", &entries).unwrap();
    assert_eq!(store.local_dir_cache_list("lib-1").unwrap(), entries);
}

#[test]
fn splits_semicolon_artists_across_catalog_queries() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("multi-artist.sqlite3")).unwrap();
    store
        .register_local_library(
            "lib-1",
            "Multi Artist",
            &[LocalLibraryFolder {
                id: "fl-1".into(),
                path: "/music".into(),
                name: "Music".into(),
            }],
        )
        .unwrap();
    let tracks = vec![
        sample_track(SampleTrackSpec {
            id: "tr-a",
            rel_dir: "Collab",
            title: "Collab One",
            album_id: "al-collab",
            album: "Collab Album",
            artist: "A-39;沙包P;初音ミク",
            genre: "Vocaloid",
            year: 2023,
            track_no: 1,
            cover_id: None,
        }),
        sample_track(SampleTrackSpec {
            id: "tr-b",
            rel_dir: "Solo",
            title: "Miku Solo",
            album_id: "al-miku",
            album: "Miku Album",
            artist: "初音ミク",
            genre: "Vocaloid",
            year: 2024,
            track_no: 1,
            cover_id: None,
        }),
        sample_track(SampleTrackSpec {
            id: "tr-c",
            rel_dir: "Fullwidth",
            title: "Duo",
            album_id: "al-duo",
            album: "Duo Album",
            artist: "A-39；沙包P",
            genre: "Vocaloid",
            year: 2024,
            track_no: 1,
            cover_id: None,
        }),
    ];
    store.upsert_local_tracks_and_covers(&tracks, &[]).unwrap();

    let artists = store
        .local_artists("lib-1", &LocalTrackPageParams::default(), true)
        .unwrap();
    assert_eq!(artists.total_record_count, 3);

    let find = |name: &str| artists.items.iter().find(|a| a.name == name).unwrap();
    let a39 = find("A-39");
    let shabao = find("沙包P");
    let miku = find("初音ミク");

    assert_eq!(a39.song_count, 2);
    assert_eq!(a39.album_count, 2);
    assert_eq!(shabao.song_count, 2);
    assert_eq!(miku.song_count, 2);

    let miku_detail = store
        .local_artist_detail("lib-1", &miku.id)
        .unwrap()
        .unwrap();
    assert_eq!(miku_detail.albums.len(), 2);

    let shabao_songs = store
        .local_songs(
            "lib-1",
            &LocalTrackPageParams {
                artist_ids: vec![shabao.id.clone()],
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(shabao_songs.total_record_count, 2);

    let a39_albums = store
        .local_albums(
            "lib-1",
            &LocalTrackPageParams {
                artist_ids: vec![a39.id.clone()],
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(a39_albums.total_record_count, 2);

    let collab_album = store
        .local_album_detail("lib-1", "al-collab")
        .unwrap()
        .unwrap();
    assert_eq!(collab_album.album.artists.len(), 3);
    assert_eq!(collab_album.songs[0].artists.len(), 3);

    let top = store.local_top_songs("lib-1", "沙包P", None, 10).unwrap();
    assert_eq!(top.len(), 2);
    let by_id = store
        .local_top_songs("lib-1", "stale", Some(&shabao.id), 10)
        .unwrap();
    assert_eq!(top, by_id);
    let related = store.local_related_artists("lib-1", &shabao.id, 1).unwrap();
    assert_eq!(related, vec![a39.clone()]);
}

#[test]
fn related_artists_rank_collaborators_before_genre_matches() {
    let (_dir, mut store) = setup_store();
    let mut track = store.local_song_detail("lib-1", "tr-3").unwrap().unwrap();
    track.artist_name = "River;Guest".into();
    store.upsert_local_tracks_and_covers(&[track], &[]).unwrap();
    store
        .upsert_track_classifications_batch(&[
            crate::TrackClassification {
                library_id: "lib-1".into(),
                track_id: "tr-1".into(),
                model_version: "discogs-effnet-v1".into(),
                primary_genre: "electronic".into(),
                primary_score: 0.9,
                sub_genres: Vec::new(),
                language: None,
                language_source: None,
                source: "model".into(),
                is_locked: false,
                updated_at: 100,
            },
            crate::TrackClassification {
                library_id: "lib-1".into(),
                track_id: "tr-3".into(),
                model_version: "discogs-effnet-v1".into(),
                primary_genre: "electronic".into(),
                primary_score: 0.9,
                sub_genres: Vec::new(),
                language: None,
                language_source: None,
                source: "model".into(),
                is_locked: false,
                updated_at: 100,
            },
        ])
        .unwrap();

    let id = local_artist_id("lib-1", "River");
    let artists = store.local_related_artists("lib-1", &id, 10).unwrap();
    assert_eq!(
        artists.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(),
        ["Guest", "Haru"]
    );
    assert!(store
        .local_related_artists("lib-1", "missing", 10)
        .unwrap()
        .is_empty());
}

#[test]
fn backfill_local_track_genres_only_fills_missing_entries() {
    let (_dir, mut store) = setup_store();
    let mut track = store.local_song_detail("lib-1", "tr-3").unwrap().unwrap();
    track.genre = None;
    track.genres = Vec::new();
    store.upsert_local_tracks_and_covers(&[track], &[]).unwrap();

    assert!(store
        .backfill_local_track_genres("lib-1", "tr-3", &["J-Pop".into(), "Rock".into()])
        .unwrap());
    let filled = store.local_song_detail("lib-1", "tr-3").unwrap().unwrap();
    assert_eq!(filled.genre.as_deref(), Some("J-Pop"));
    assert_eq!(filled.genres, vec!["J-Pop", "Rock"]);

    // Subsequent backfill must never overwrite existing non-empty genres.
    assert!(!store
        .backfill_local_track_genres("lib-1", "tr-3", &["Jazz".into()])
        .unwrap());
    let unchanged = store.local_song_detail("lib-1", "tr-3").unwrap().unwrap();
    assert_eq!(unchanged.genre.as_deref(), Some("J-Pop"));
    assert_eq!(unchanged.genres, vec!["J-Pop", "Rock"]);
}

#[test]
fn backfill_local_track_genres_batch_fills_only_empty_and_never_touches_files() {
    let (_dir, mut store) = setup_store();
    // Make tr-2 and tr-3 empty-genre while tr-1 keeps "Electronic".
    let mut t2 = store.local_song_detail("lib-1", "tr-2").unwrap().unwrap();
    t2.genre = None;
    t2.genres = Vec::new();
    let mut t3 = store.local_song_detail("lib-1", "tr-3").unwrap().unwrap();
    t3.genre = Some("   ".into());
    t3.genres = Vec::new();
    store
        .upsert_local_tracks_and_covers(&[t2, t3], &[])
        .unwrap();

    let updated = store
        .backfill_local_track_genres_batch(
            "lib-1",
            &[
                ("tr-1".into(), vec!["Jazz".into()]),
                ("tr-2".into(), vec!["Synth-Pop".into(), "Electronic".into()]),
                ("tr-3".into(), vec!["Folk".into()]),
                ("".into(), vec!["Pop".into()]),
                ("tr-missing".into(), vec!["Pop".into()]),
            ],
        )
        .unwrap();
    assert_eq!(updated, 2);

    let tr1 = store.local_song_detail("lib-1", "tr-1").unwrap().unwrap();
    assert_eq!(tr1.genre.as_deref(), Some("Electronic"));
    assert_eq!(tr1.genres, vec!["Electronic"]);

    let tr2 = store.local_song_detail("lib-1", "tr-2").unwrap().unwrap();
    assert_eq!(tr2.genre.as_deref(), Some("Synth-Pop"));
    assert_eq!(tr2.genres, vec!["Synth-Pop", "Electronic"]);

    let tr3 = store.local_song_detail("lib-1", "tr-3").unwrap().unwrap();
    assert_eq!(tr3.genre.as_deref(), Some("Folk"));
    assert_eq!(tr3.genres, vec!["Folk"]);
}

#[test]
fn backfill_local_track_genres_batch_handles_partial_tags_whitespace_and_concurrency() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("concurrent-backfill.sqlite3");
    {
        let mut store = Store::open(&db_path).unwrap();
        store
            .register_local_library(
                "lib-1",
                "Concurrent",
                &[LocalLibraryFolder {
                    id: "fl-1".into(),
                    path: "/music".into(),
                    name: "Music".into(),
                }],
            )
            .unwrap();
        let mut t_genre_only = sample_track(SampleTrackSpec {
            id: "tr-genre-only",
            rel_dir: "A",
            title: "GenreOnly",
            album_id: "al-a",
            album: "A",
            artist: "ArtistA",
            genre: "Rock",
            year: 2020,
            track_no: 1,
            cover_id: None,
        });
        t_genre_only.genres = Vec::new(); // genres_json == "[]" while genre == "Rock"

        let mut t_json_only = sample_track(SampleTrackSpec {
            id: "tr-json-only",
            rel_dir: "A",
            title: "JsonOnly",
            album_id: "al-a",
            album: "A",
            artist: "ArtistA",
            genre: "",
            year: 2020,
            track_no: 2,
            cover_id: None,
        });
        t_json_only.genre = None;
        t_json_only.genres = vec!["Ambient".into()]; // genre is NULL while genres_json == ["Ambient"]

        let mut empty_tracks = Vec::new();
        for i in 0..8 {
            let mut t = sample_track(SampleTrackSpec {
                id: &format!("tr-empty-{i}"),
                rel_dir: "B",
                title: &format!("Empty {i}"),
                album_id: "al-b",
                album: "B",
                artist: "ArtistB",
                genre: "",
                year: 2021,
                track_no: i + 1,
                cover_id: None,
            });
            t.genre = if i % 2 == 0 { None } else { Some("   ".into()) };
            t.genres = Vec::new();
            empty_tracks.push(t);
        }

        let mut all = vec![t_genre_only, t_json_only];
        all.extend(empty_tracks);
        store.upsert_local_tracks_and_covers(&all, &[]).unwrap();
    }

    // Spawn 4 concurrent threads opening WAL connections and racing batches.
    let mut handles = Vec::new();
    for worker in 0..4 {
        let path = db_path.clone();
        handles.push(std::thread::spawn(move || {
            let mut conn = Store::open(&path).unwrap();
            let mut items = vec![
                ("tr-genre-only".to_string(), vec!["Pop".into()]),
                ("tr-json-only".to_string(), vec!["Pop".into()]),
                ("tr-empty-0".to_string(), vec!["   ".into(), "".into()]),
            ];
            for i in 1..8 {
                items.push((
                    format!("tr-empty-{i}"),
                    vec!["  ".into(), format!("GenreW{worker}"), "Electronic".into()],
                ));
            }
            conn.backfill_local_track_genres_batch("lib-1", &items)
                .unwrap()
        }));
    }

    let total_updates: usize = handles.into_iter().map(|h| h.join().unwrap()).sum();
    // Exactly tr-empty-1..=7 (7 tracks) should be updated once total across all racing workers.
    assert_eq!(total_updates, 7);

    let store = Store::open(&db_path).unwrap();
    let genre_only = store
        .local_song_detail("lib-1", "tr-genre-only")
        .unwrap()
        .unwrap();
    assert_eq!(genre_only.genre.as_deref(), Some("Rock"));
    assert!(genre_only.genres.is_empty());

    let json_only = store
        .local_song_detail("lib-1", "tr-json-only")
        .unwrap()
        .unwrap();
    assert_eq!(json_only.genre, None);
    assert_eq!(json_only.genres, vec!["Ambient"]);

    let empty_0 = store
        .local_song_detail("lib-1", "tr-empty-0")
        .unwrap()
        .unwrap();
    assert_eq!(empty_0.genre, None);
    assert!(empty_0.genres.is_empty());

    for i in 1..8 {
        let tr = store
            .local_song_detail("lib-1", &format!("tr-empty-{i}"))
            .unwrap()
            .unwrap();
        assert!(tr.genre.as_deref().is_some_and(|g| g.starts_with("GenreW")));
        assert_eq!(tr.genres.len(), 2);
        assert_eq!(tr.genres[1], "Electronic");
    }
}

#[test]
fn local_genres_uses_only_classifications_without_tag_fallback() {
    let (_dir, mut store) = setup_store();
    store
        .upsert_track_classification(&crate::TrackClassification {
            library_id: "lib-1".into(),
            track_id: "tr-1".into(),
            model_version: "discogs-effnet-v1".into(),
            primary_genre: "ambient".into(),
            primary_score: 0.88,
            sub_genres: Vec::new(),
            language: None,
            language_source: None,
            source: "model".into(),
            is_locked: false,
            updated_at: 100,
        })
        .unwrap();
    let genres = store
        .local_genres("lib-1", &LocalTrackPageParams::default())
        .unwrap();
    let count_for = |name: &str| {
        genres
            .items
            .iter()
            .find(|g| g.name == name)
            .map_or(0, |g| g.song_count)
    };
    // Only classified tr-1 appears; unclassified tr-2 & tr-3 never expose raw tags.
    assert_eq!(genres.total_record_count, 1);
    assert_eq!(count_for("ambient"), 1);
    assert_eq!(count_for("Electronic"), 0);
    assert_eq!(count_for("Acoustic"), 0);

    // Track listing also exposes only classified genres.
    let detail = store.local_album_detail("lib-1", "al-1").unwrap().unwrap();
    let tr1 = detail.songs.iter().find(|s| s.id == "tr-1").unwrap();
    let tr2 = detail.songs.iter().find(|s| s.id == "tr-2").unwrap();
    assert_eq!(tr1.genres, vec!["ambient".to_string()]);
    assert!(tr2.genres.is_empty());
}

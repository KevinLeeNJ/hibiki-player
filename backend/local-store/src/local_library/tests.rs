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
        artist_id: format!("ar-{}", spec.artist),
        artist_name: spec.artist.into(),
        album_artist_id: format!("ar-{}", spec.artist),
        album_artist_name: spec.artist.into(),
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
    assert_eq!(genres.total_record_count, 2);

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

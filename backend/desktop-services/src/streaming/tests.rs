use super::clean::{clean_title, decode_html_entities, similarity_score};
use super::metadata::{build_cache_key, merge_enriched, order_enabled_platforms};
use super::model::{
    EnrichedMetadata, MetadataCachedGenresItem, MetadataCachedGenresRequest, MetadataEnrichRequest,
    StreamingAlbumDetailRequest, StreamingArtistAlbumsRequest, StreamingArtistDetailRequest,
    StreamingPlatform, StreamingTrack,
};
use super::providers::{bilibili, external, kugou, kuwo, migu, netease, qq};
use serde_json::{json, Value};

#[test]
fn cleans_bilibili_and_streaming_noise_titles() {
    assert_eq!(
        clean_title("<em>周杰伦</em> - 晴天【官方MV】 (4K Hi-Res) [附中日字幕]"),
        "周杰伦 - 晴天"
    );
    assert_eq!(
        decode_html_entities("Rock &amp; Roll &quot;1&quot;"),
        "Rock & Roll \"1\""
    );
    assert!(similarity_score("晴天", "周杰伦 晴天【官方MV】") > 0.7);
}

#[test]
fn parses_all_six_platform_fixtures() {
    let wy_json = json!({
        "result": {
            "songCount": 50,
            "songs": [{
                "id": 186016,
                "name": "晴天",
                "ar": [{ "name": "周杰伦" }],
                "al": { "id": 18905, "name": "叶惠美", "picUrl": "http://p1.music.126.net/a.jpg" },
                "dt": 269000,
                "no": 3,
                "publishTime": 1059580800000i64,
                "sq": {}, "h": {}
            }]
        }
    });
    let (wy, wy_more) = netease::parse_search_response(&wy_json);
    assert!(wy_more);
    assert_eq!(wy.len(), 1);
    assert_eq!(wy[0].platform, StreamingPlatform::Wy);
    assert_eq!(wy[0].track_number, Some(3));
    assert_eq!(wy[0].year, Some(2003));
    assert!(wy[0].cover_url.as_deref().unwrap().starts_with("https://"));

    let tx_json = json!({
        "meta": { "sum": 10 },
        "body": {
            "item_song": [{
                "id": 97773,
                "mid": "0039MnYb0qxYhV",
                "name": "晴天",
                "singer": [{ "name": "周杰伦" }],
                "album": { "name": "叶惠美", "mid": "000MkMni19ClKG" },
                "interval": 269,
                "index_album": 3,
                "time_public": "2003-07-31",
                "file": { "size_flac": 1000, "size_320mp3": 500 }
            }]
        }
    });
    let (tx, tx_more) = qq::parse_search_response(&tx_json);
    assert!(tx_more);
    assert_eq!(tx[0].year, Some(2003));
    assert_eq!(tx[0].track_number, Some(3));
    assert!(tx[0]
        .cover_url
        .as_deref()
        .unwrap()
        .contains("000MkMni19ClKG"));

    let kw_json = json!({
        "TOTAL": "2",
        "abslist": [{
            "MUSICRID": "MUSIC_228908",
            "SONGNAME": "Rock &amp; Roll",
            "ARTIST": "A &amp; B",
            "ALBUM": "Album X",
            "DURATION": "200",
            "RELEASEDATE": "2020-05-01",
            "N_MINFO": "format:flac;bitrate:320"
        }]
    });
    let (kw, kw_more) = kuwo::parse_search_response(&kw_json);
    assert!(kw_more);
    assert_eq!(kw[0].id, "228908");
    assert_eq!(kw[0].title, "Rock & Roll");
    assert_eq!(kw[0].year, Some(2020));

    let kg_json = json!({
        "data": {
            "total": 5,
            "lists": [{
                "FileHash": "HASH1",
                "SQFileHash": "SQ1",
                "SongName": "Sky",
                "Singers": [{ "name": "Haru" }],
                "AlbumName": "Horizon",
                "Duration": 180,
                "Image": "http://imge.kugou.com/{size}/a.jpg",
                "Grp": [{
                    "FileHash": "HASH2",
                    "SongName": "Sky (Live)",
                    "SingerName": "Haru",
                    "Duration": 190
                }]
            }]
        }
    });
    let (kg, kg_more) = kugou::parse_search_response(&kg_json);
    assert!(kg_more);
    assert_eq!(kg.len(), 2);
    assert!(kg[0].cover_url.as_deref().unwrap().contains("/400/"));

    let mg_json = json!({
        "songResultData": {
            "totalCount": "3",
            "result": [{
                "id": "100",
                "copyrightId": "CP100",
                "name": "Dawn",
                "singers": [{ "name": "Mina" }],
                "albums": [{ "id": "A1", "name": "First" }],
                "imgItems": [{ "img": "http://d.musicapp.migu.cn/p.jpg" }],
                "rateFormats": [{ "formatType": "SQ" }],
                "publishDate": "2021-01-01"
            }]
        }
    });
    let (mg, mg_more) = migu::parse_search_response(&mg_json);
    assert!(mg_more);
    assert_eq!(mg[0].year, Some(2021));

    let bili_json = json!({
        "data": {
            "page": 1,
            "numPages": 3,
            "result": [{
                "bvid": "BV1xx411c7mD",
                "title": "<em>晴天</em>【官方MV】",
                "author": "Uploader",
                "duration": "4:29",
                "pic": "//i0.hdslb.com/bfs/archive/abc.jpg"
            }]
        }
    });
    let (bili, bili_more) = bilibili::parse_search_response(&bili_json);
    assert!(bili_more);
    assert_eq!(bili[0].id, "BV1xx411c7mD");
    assert_eq!(bili[0].duration_ms, Some(269_000));
    assert!(bili[0]
        .cover_url
        .as_deref()
        .unwrap()
        .starts_with("https://"));
}

#[test]
fn derives_and_signs_bilibili_wbi_params() {
    let key = bilibili::derive_mixin_key(
        "7cd084941338484aae1ad9425b84077c",
        "4932caff0ff746eab6f01bf08b70ac45",
    );
    assert_eq!(key.len(), 32);
    let signed = bilibili::sign_wbi_params(
        &[
            ("keyword".into(), "test!".into()),
            ("page".into(), "1".into()),
        ],
        &key,
        1700000000,
    );
    assert!(signed.contains("keyword=test"));
    assert!(!signed.contains("test!"));
    assert!(signed.contains("wts=1700000000"));
    assert!(signed.contains("&w_rid="));
}

#[test]
fn orders_platforms_and_merges_only_missing_metadata() {
    let ordered = order_enabled_platforms(&["bili".into(), "tx".into(), "wy".into()]);
    assert_eq!(ordered, vec!["wy", "tx"]);

    let mut base = EnrichedMetadata::default();
    merge_enriched(
        &mut base,
        EnrichedMetadata {
            image_url: Some("https://wy/img.jpg".into()),
            year: Some(2003),
            ..Default::default()
        },
        "wy",
    );
    merge_enriched(
        &mut base,
        EnrichedMetadata {
            image_url: Some("https://tx/img.jpg".into()),
            description: Some("Classic album".into()),
            ..Default::default()
        },
        "tx",
    );
    assert_eq!(base.image_url.as_deref(), Some("https://wy/img.jpg"));
    assert_eq!(base.description.as_deref(), Some("Classic album"));
    assert_eq!(
        base.field_sources.get("imageUrl").map(String::as_str),
        Some("wy")
    );
    assert_eq!(
        base.field_sources.get("description").map(String::as_str),
        Some("tx")
    );

    let req = MetadataEnrichRequest {
        entity_type: "album".into(),
        name: "1701".into(),
        artist: Some("李志".into()),
        enabled_platforms: vec!["tx".into(), "wy".into()],
        ..Default::default()
    };
    assert!(build_cache_key(&req).ends_with("tx,wy"));
}

#[test]
fn rejects_low_similarity_candidates_and_merges_track_numbers() {
    use super::providers::pick_best_match;
    let candidates = vec![
        json!({ "name": "完全无关的专辑" }),
        json!({ "name": "1701 (Deluxe)" }),
    ];
    let picked = pick_best_match(&candidates, "1701", |v| {
        v.get("name").and_then(|s| s.as_str())
    });
    assert_eq!(
        picked.and_then(|v| v.get("name").and_then(|s| s.as_str())),
        Some("1701 (Deluxe)")
    );

    let bad = vec![json!({ "name": "Totally Different" })];
    assert!(pick_best_match(&bad, "1701", |v| v.get("name").and_then(|s| s.as_str())).is_none());

    let mut base = EnrichedMetadata::default();
    let mut incoming = EnrichedMetadata::default();
    incoming.track_numbers.insert("热河".into(), 2);
    merge_enriched(&mut base, incoming, "wy");
    assert_eq!(base.track_numbers.get("热河"), Some(&2));
    assert_eq!(
        base.field_sources.get("trackNumbers").map(String::as_str),
        Some("wy")
    );
}

#[test]
fn computes_unqueried_platforms_and_merges_partial_fill_cleanly() {
    use super::metadata::{merge_into_existing, unqueried_platforms};
    let ordered = vec!["wy".into(), "tx".into(), "kg".into()];
    let remaining = unqueried_platforms(&ordered, &["wy".into()]);
    assert_eq!(remaining, vec!["tx", "kg"]);
    assert!(unqueried_platforms(&ordered, &ordered).is_empty());

    let mut base = EnrichedMetadata {
        image_url: Some("https://wy/a.jpg".into()),
        queried_platforms: vec!["wy".into()],
        ..Default::default()
    };
    base.field_sources.insert("imageUrl".into(), "wy".into());

    let mut extra = EnrichedMetadata {
        image_url: Some("https://tx/b.jpg".into()),
        description: Some("Bio from kg".into()),
        source_platform: Some("tx".into()),
        ..Default::default()
    };
    extra.field_sources.insert("imageUrl".into(), "tx".into());
    extra
        .field_sources
        .insert("description".into(), "kg".into());

    merge_into_existing(&mut base, extra, &["tx".into(), "kg".into()]);
    assert_eq!(base.image_url.as_deref(), Some("https://wy/a.jpg"));
    assert_eq!(
        base.field_sources.get("imageUrl").map(String::as_str),
        Some("wy")
    );
    assert_eq!(base.description.as_deref(), Some("Bio from kg"));
    assert_eq!(
        base.field_sources.get("description").map(String::as_str),
        Some("kg")
    );
    assert_eq!(base.queried_platforms, vec!["wy", "tx", "kg"]);
}

#[tokio::test]
async fn enrichment_swr_returns_stale_hit_immediately() {
    use super::metadata::EnrichmentCoordinator;
    use music_local_store::{MetadataCacheEntry, Store};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::sync::Semaphore;

    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let payload = serde_json::to_string(&EnrichedMetadata {
        description: Some("Cached bio".into()),
        queried_platforms: vec!["wy".into()],
        source_platform: Some("wy".into()),
        ..Default::default()
    })
    .unwrap();
    let req = MetadataEnrichRequest {
        entity_type: "artist".into(),
        name: "TestArtist".into(),
        enabled_platforms: vec!["wy".into()],
        ..Default::default()
    };
    let key = build_cache_key(&req);
    store
        .put_metadata_cache(&MetadataCacheEntry {
            cache_key: key,
            entity_type: "artist".into(),
            source_platform: Some("wy".into()),
            byte_size: payload.len() as i64,
            payload_json: payload,
            status: "hit".into(),
            fetched_at: now - 10_000,
            accessed_at: now - 10_000,
            // Expired 1 second ago, well within 180-day SWR window.
            expires_at: now - 1_000,
        })
        .unwrap();

    let coordinator = EnrichmentCoordinator::default();
    let shared_store = Arc::new(Mutex::new(Some(store)));
    let gate = Arc::new(Semaphore::new(2));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(50))
        .build()
        .unwrap();

    let res = coordinator
        .enrich(&client, &shared_store, &gate, 10_000_000, req)
        .await;
    assert!(res.from_cache);
    assert_eq!(res.description.as_deref(), Some("Cached bio"));
}

#[test]
fn picks_first_tie_rejects_placeholders_and_parses_qq_singer_array() {
    use super::providers::{is_placeholder_image_url, pick_best_match};

    let ties = vec![
        json!({ "id": 1, "name": "Ayase" }),
        json!({ "id": 2, "name": "AYASE" }),
    ];
    let picked = pick_best_match(&ties, "Ayase", |v| v.get("name").and_then(Value::as_str));
    assert_eq!(
        picked.and_then(|v| v.get("id").and_then(Value::as_i64)),
        Some(1)
    );

    assert!(is_placeholder_image_url(
        "https://p2.music.126.net/6y-UleORITEDbvrOLV0Q8A==/5639395138885805.jpg"
    ));
    assert!(is_placeholder_image_url(
        "https://lastfm.freetls.fastly.net/i/u/300x300/2a96cbd8b46e442fc41c2b86b821562f.png"
    ));
    assert!(!is_placeholder_image_url(
        "https://p2.music.126.net/dYKRaT9i53is2sGfLO2QcQ==/109951165253432028.jpg"
    ));

    let ne_candidates = vec![
        json!({
            "id": 100,
            "name": "初音ミク",
            "trans": "初音未来",
            "alias": ["Hatsune Miku"],
            "picUrl": "https://p1.music.126.net/4JX_c-M61K0MTn4K2DT4Sg==/109951172350537735.jpg",
            "img1v1Url": "https://p1.music.126.net/9vDGt6BedyJz8KMV7GDwlw==/109951172350533947.jpg"
        }),
        json!({
            "id": 200,
            "name": "初音ミク",
            "picUrl": null,
            "img1v1Url": "https://p1.music.126.net/6y-UleORITEDbvrOLV0Q8A==/5639395138885805.jpg"
        }),
    ];
    let ne_by_alias = netease::pick_artist_candidate(&ne_candidates, "初音未来");
    assert_eq!(
        ne_by_alias.and_then(|v| v.get("id").and_then(Value::as_i64)),
        Some(100)
    );
    let ne_prefer_pic = netease::pick_artist_candidate(&ne_candidates, "初音ミク");
    assert_eq!(
        ne_prefer_pic.and_then(|v| v.get("id").and_then(Value::as_i64)),
        Some(100)
    );

    let qq_data = json!({
        "body": {
            "singer": [{
                "singerMID": "001roeea0YJtM9",
                "singerName": "Ayase",
                "singerPic": "http://y.gtimg.cn/music/photo_new/T001R150x150M000001roeea0YJtM9_4.jpg"
            }]
        }
    });
    let qq_meta = qq::parse_artist_enrich_response(&qq_data, "Ayase").unwrap();
    assert_eq!(
        qq_meta.platform_ids.get("tx").map(String::as_str),
        Some("001roeea0YJtM9")
    );
    assert_eq!(
        qq_meta.image_url.as_deref(),
        Some("https://y.gtimg.cn/music/photo_new/T001R500x500M000001roeea0YJtM9_4.jpg")
    );
}

#[test]
fn ignores_zero_release_artist_stub_accounts() {
    let ne_candidates = vec![
        json!({
            "id": 999,
            "name": "董亚千",
            "albumSize": 0,
            "musicSize": 0,
            "picUrl": "https://p1.music.126.net/fake-meme/123456.jpg"
        }),
        json!({
            "id": 101,
            "name": "董亚千",
            "albumSize": 2,
            "musicSize": 18,
            "picUrl": "https://p1.music.126.net/real-artist/654321.jpg"
        }),
    ];
    let picked = netease::pick_artist_candidate(&ne_candidates, "董亚千");
    assert_eq!(
        picked.and_then(|v| v.get("id").and_then(Value::as_i64)),
        Some(101)
    );

    let only_zero = vec![json!({
        "id": 999,
        "name": "董亚千",
        "albumSize": 0,
        "picUrl": "https://p1.music.126.net/fake-meme/123456.jpg"
    })];
    assert!(netease::pick_artist_candidate(&only_zero, "董亚千").is_none());

    let qq_data = json!({
        "body": {
            "singer": [
                {
                    "singerMID": "000fake",
                    "singerName": "董亚千",
                    "albumNum": 0,
                    "songNum": 0,
                    "singerPic": "https://y.gtimg.cn/fake.jpg"
                },
                {
                    "singerMID": "000real",
                    "singerName": "董亚千",
                    "albumNum": 1,
                    "songNum": 9,
                    "singerPic": "https://y.gtimg.cn/real.jpg"
                }
            ]
        }
    });
    let qq_picked = qq::parse_artist_enrich_response(&qq_data, "董亚千").unwrap();
    assert_eq!(
        qq_picked.platform_ids.get("tx").map(String::as_str),
        Some("000real")
    );
}

#[test]
fn strips_real_library_title_noise_and_extracts_core_title() {
    use super::song_match::{core_song_title, is_unknown_album, strip_song_title_noise};

    assert_eq!(
        strip_song_title_noise("恋ひ恋う縁 （以恋结缘）"),
        "恋ひ恋う縁"
    );
    assert_eq!(strip_song_title_noise("テトリス（Tetoris）"), "テトリス");
    assert_eq!(
        strip_song_title_noise("绅士-《是！尚先生》电视剧插曲|《记忆清除者》网络大电影插曲"),
        "绅士"
    );
    assert_eq!(
        strip_song_title_noise("なんでもないや （没什么大不了） (Movie ver.)"),
        "なんでもないや"
    );
    assert_eq!(core_song_title("テトリス（Tetoris）"), "テトリス");
    assert!(is_unknown_album("[Unknown Album]"));
    assert!(is_unknown_album("  unknown album "));
    assert!(!is_unknown_album("依然范特西"));
}

#[test]
fn matches_songs_by_title_and_duration_with_soft_artist_bonus() {
    use super::model::{SongAnchorHint, StreamingTrack};
    use super::song_match::{pick_best_song_candidate, score_song_candidate};

    let make = |id: &str, title: &str, artists: &[&str], dur_ms: u64, album: &str| StreamingTrack {
        platform: StreamingPlatform::Wy,
        id: id.into(),
        title: title.into(),
        clean_title: title.into(),
        aliases: Vec::new(),
        artists: artists.iter().map(|s| (*s).into()).collect(),
        artist_ids: vec![format!("ar-{id}")],
        album: Some(album.into()),
        album_id: Some(format!("al-{id}")),
        duration_ms: Some(dur_ms),
        cover_url: Some("https://example.com/c.jpg".into()),
        year: Some(2020),
        release_date: None,
        track_number: Some(1),
        genres: Vec::new(),
        description: None,
        qualities: Vec::new(),
        page_count: None,
        web_url: None,
        extra: Value::Null,
        score: None,
    };

    // Same title, different duration -> strictly rejects wrong duration
    let king_query = SongAnchorHint {
        title: "KING".into(),
        duration_ms: Some(135_000),
        artist: Some("kanaria;GUMI".into()),
        album: Some("KING".into()),
    };
    let king_candidates = vec![
        make("wrong", "KING", &["kanaria"], 215_000, "KING"),
        make("right", "KING", &["Kanaria"], 135_500, "KING"),
    ];
    assert!(score_song_candidate(&king_query, &king_candidates[0]).is_none());
    assert_eq!(
        pick_best_song_candidate(&king_query, &king_candidates).map(|t| t.id.as_str()),
        Some("right")
    );

    // Collaborator mismatch (query has A;B, candidate has A only)
    let collab_query = SongAnchorHint {
        title: "千里之外".into(),
        duration_ms: Some(256_000),
        artist: Some("周杰伦;费玉清".into()),
        album: Some("依然范特西".into()),
    };
    let solo_cand = make("1", "千里之外", &["周杰伦"], 256_000, "依然范特西");
    assert!(score_song_candidate(&collab_query, &solo_cand).is_some());

    // Alias / language mismatch -> still passes on title + duration with zero artist penalty
    let miku_query = SongAnchorHint {
        title: "ツギハギスタッカート（拼凑的断音）".into(),
        duration_ms: Some(248_000),
        artist: Some("初音未来".into()),
        album: None,
    };
    let miku_cand = make(
        "2",
        "ツギハギスタッカート",
        &["初音ミク"],
        248_200,
        "EVERGREEN",
    );
    assert!(score_song_candidate(&miku_query, &miku_cand).is_some());

    let train_query = SongAnchorHint {
        title: "白兰鸽巡游记".into(),
        duration_ms: Some(270_000),
        artist: Some("丢火车乐队".into()),
        album: None,
    };
    let train_cand = make("3", "白兰鸽巡游记", &["丢火车"], 270_500, "游歌");
    assert!(score_song_candidate(&train_query, &train_cand).is_some());

    let niigo_query = SongAnchorHint {
        title: "余花にみとれて".into(),
        duration_ms: Some(210_000),
        artist: Some("25時;ナイトコードで。".into()),
        album: None,
    };
    let niigo_cand = make(
        "4",
        "余花にみとれて",
        &["25時、ナイトコードで。"],
        210_000,
        "DNA",
    );
    assert!(score_song_candidate(&niigo_query, &niigo_cand).is_some());
}

#[test]
fn picks_artist_id_from_matched_tracks_and_prefers_rich_catalog_ties() {
    use super::model::StreamingTrack;
    use super::song_match::pick_artist_id_from_tracks;

    let t1 = StreamingTrack {
        platform: StreamingPlatform::Wy,
        id: "1".into(),
        title: "A".into(),
        clean_title: "A".into(),
        aliases: Vec::new(),
        artists: vec!["周杰伦".into(), "费玉清".into()],
        artist_ids: vec!["6452".into(), "2738".into()],
        album: None,
        album_id: None,
        duration_ms: Some(200_000),
        cover_url: None,
        year: None,
        release_date: None,
        track_number: None,
        genres: Vec::new(),
        description: None,
        qualities: Vec::new(),
        page_count: None,
        web_url: None,
        extra: Value::Null,
        score: None,
    };
    let t2 = StreamingTrack {
        platform: StreamingPlatform::Wy,
        id: "2".into(),
        title: "B".into(),
        clean_title: "B".into(),
        aliases: Vec::new(),
        artists: vec!["周杰伦".into()],
        artist_ids: vec!["6452".into()],
        album: None,
        album_id: None,
        duration_ms: Some(210_000),
        cover_url: None,
        year: None,
        release_date: None,
        track_number: None,
        genres: Vec::new(),
        description: None,
        qualities: Vec::new(),
        page_count: None,
        web_url: None,
        extra: Value::Null,
        score: None,
    };
    assert_eq!(
        pick_artist_id_from_tracks("周杰伦", &[t1, t2]).as_deref(),
        Some("6452")
    );

    // Provider parse_search_response extracts artist_ids aligned with artists
    let wy_json = json!({
        "result": {
            "songCount": 1,
            "songs": [{
                "id": 186016,
                "name": "晴天",
                "ar": [{ "id": 6452, "name": "周杰伦" }],
                "al": { "id": 18905, "name": "叶惠美" },
                "dt": 269000
            }]
        }
    });
    let (wy, _) = netease::parse_search_response(&wy_json);
    assert_eq!(wy[0].artist_ids, vec!["6452"]);

    let qq_json = json!({
        "meta": { "sum": 1 },
        "body": {
            "item_song": [{
                "id": 97773,
                "mid": "0039MnYb0qxYhV",
                "name": "晴天",
                "singer": [{ "mid": "0025NhlN2yWrP4", "name": "周杰伦" }],
                "album": { "name": "叶惠美", "mid": "000MkMni19ClKG" },
                "interval": 269
            }]
        }
    });
    let (tx, _) = qq::parse_search_response(&qq_json);
    assert_eq!(tx[0].artist_ids, vec!["0025NhlN2yWrP4"]);

    // Tie-break prefers artist with image and larger catalog over empty duplicate
    let ne_ties = vec![
        json!({ "id": 1, "name": "40mP", "albumSize": 1, "musicSize": 2, "picUrl": "" }),
        json!({
            "id": 2,
            "name": "40mP",
            "albumSize": 20,
            "musicSize": 150,
            "picUrl": "https://p1.music.126.net/real-40mp.jpg"
        }),
    ];
    assert_eq!(
        netease::pick_artist_candidate(&ne_ties, "40mP")
            .and_then(|v| v.get("id").and_then(Value::as_i64)),
        Some(2)
    );
}

#[test]
fn song_cache_key_ignores_artist_and_platform_ids_only_counts_as_miss() {
    use super::metadata::has_any_field;

    let r1 = MetadataEnrichRequest {
        entity_type: "song".into(),
        name: "千里之外 (Live)".into(),
        artist: Some("周杰伦".into()),
        duration_ms: Some(256_100),
        enabled_platforms: vec!["wy".into(), "tx".into()],
        ..Default::default()
    };
    let r2 = MetadataEnrichRequest {
        entity_type: "song".into(),
        name: "千里之外".into(),
        artist: Some("周杰伦;费玉清".into()),
        duration_ms: Some(256_200),
        enabled_platforms: vec!["tx".into(), "wy".into()],
        ..Default::default()
    };
    assert_eq!(build_cache_key(&r1), build_cache_key(&r2));
    assert!(build_cache_key(&r1).starts_with("meta:v4:song:"));

    let mut ids_only = EnrichedMetadata::default();
    ids_only.platform_ids.insert("wy".into(), "30329498".into());
    assert!(!has_any_field(&ids_only));
}

#[test]
fn detects_image_only_requests_and_preserves_middle_dot_in_artist_hint() {
    use super::metadata::{is_image_only_request, unqueried_platforms};
    use super::song_match::first_artist_hint;

    assert!(is_image_only_request(&["imageUrl".into()]));
    assert!(!is_image_only_request(&[]));
    assert!(!is_image_only_request(&[
        "imageUrl".into(),
        "description".into()
    ]));

    assert_eq!(
        first_artist_hint(Some("迈克尔·杰克逊")).as_deref(),
        Some("迈克尔·杰克逊")
    );
    assert_eq!(
        first_artist_hint(Some("P·K·14;重塑雕像的权利")).as_deref(),
        Some("P·K·14")
    );
    assert_eq!(
        first_artist_hint(Some("周杰伦；费玉清")).as_deref(),
        Some("周杰伦")
    );

    // After an image-only hit leaves wy out of queried_platforms, detail requests still retry wy.
    let ordered = vec!["wy".into(), "tx".into()];
    assert_eq!(unqueried_platforms(&ordered, &[]), ordered);
    assert_eq!(unqueried_platforms(&ordered, &["tx".into()]), vec!["wy"]);
}

#[tokio::test]
async fn enrichment_skips_musicbrainz_on_image_only_artist_cache_hit() {
    use super::metadata::EnrichmentCoordinator;
    use music_local_store::{MetadataCacheEntry, Store};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::sync::Semaphore;

    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let payload = serde_json::to_string(&EnrichedMetadata {
        queried_platforms: vec!["wy".into(), "tx".into()],
        ..Default::default()
    })
    .unwrap();
    let req = MetadataEnrichRequest {
        entity_type: "artist".into(),
        name: "NoAvatarArtist".into(),
        missing_fields: vec!["imageUrl".into()],
        enabled_platforms: vec!["wy".into(), "tx".into(), "musicbrainz".into()],
        ..Default::default()
    };
    let key = build_cache_key(&req);
    store
        .put_metadata_cache(&MetadataCacheEntry {
            cache_key: key,
            entity_type: "artist".into(),
            source_platform: None,
            byte_size: payload.len() as i64,
            payload_json: payload,
            status: "miss".into(),
            fetched_at: now - 1_000,
            accessed_at: now - 1_000,
            expires_at: now + 60_000,
        })
        .unwrap();

    let coordinator = EnrichmentCoordinator::default();
    let shared_store = Arc::new(Mutex::new(Some(store)));
    let gate = Arc::new(Semaphore::new(2));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(50))
        .build()
        .unwrap();

    let res = coordinator
        .enrich(&client, &shared_store, &gate, 10_000_000, req)
        .await;
    assert!(res.from_cache);
    assert!(res.image_url.is_none());
}

#[test]
fn rejects_netease_gray_silhouette_placeholder_url() {
    use super::providers::is_placeholder_image_url;

    assert!(is_placeholder_image_url(
        "https://p4.music.126.net/VnZiScyynLG7atLIZ2YPkw==/18686200114669622.jpg?param=500y500"
    ));
    assert!(is_placeholder_image_url(
        "https://p3.music.126.net/VnZiScyynLG7atLIZ2YPkw==/18686200114669622.jpg?param=240y240"
    ));
}

#[tokio::test]
async fn upgraded_artist_cache_does_not_refetch_for_missing_genres() {
    use super::metadata::{platform_can_contribute, EnrichmentCoordinator};
    use super::model::SongAnchorHint;
    use music_local_store::{MetadataCacheEntry, Store};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::sync::Semaphore;

    let cached_meta = EnrichedMetadata {
        image_url: Some("https://p4.music.126.net/real.jpg".into()),
        description: Some("Existing bio".into()),
        source_platform: Some("wy".into()),
        queried_platforms: vec!["wy".into()],
        sample_songs_upgraded: true,
        ..Default::default()
    };
    let missing = vec!["imageUrl".into(), "description".into(), "genres".into()];
    assert!(!platform_can_contribute(
        "artist",
        "wy",
        &cached_meta,
        &missing
    ));
    assert!(!platform_can_contribute(
        "artist",
        "tx",
        &cached_meta,
        &missing
    ));
    assert!(!platform_can_contribute(
        "artist",
        "kw",
        &cached_meta,
        &missing
    ));
    assert!(!platform_can_contribute(
        "artist",
        "mg",
        &cached_meta,
        &missing
    ));
    assert!(platform_can_contribute(
        "artist",
        "musicbrainz",
        &cached_meta,
        &missing
    ));

    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let payload = serde_json::to_string(&cached_meta).unwrap();
    let req = MetadataEnrichRequest {
        entity_type: "artist".into(),
        name: "CachedArtist".into(),
        sample_songs: vec![SongAnchorHint {
            title: "Song A".into(),
            duration_ms: Some(200_000),
            ..Default::default()
        }],
        missing_fields: missing,
        enabled_platforms: vec!["wy".into(), "tx".into(), "kw".into(), "mg".into()],
        ..Default::default()
    };
    let key = build_cache_key(&req);
    store
        .put_metadata_cache(&MetadataCacheEntry {
            cache_key: key,
            entity_type: "artist".into(),
            source_platform: Some("wy".into()),
            byte_size: payload.len() as i64,
            payload_json: payload,
            status: "hit".into(),
            fetched_at: now - 1_000,
            accessed_at: now - 1_000,
            expires_at: now + 60_000,
        })
        .unwrap();

    let coordinator = EnrichmentCoordinator::default();
    let shared_store = Arc::new(Mutex::new(Some(store)));
    let gate = Arc::new(Semaphore::new(2));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(50))
        .build()
        .unwrap();

    let res = coordinator
        .enrich(&client, &shared_store, &gate, 10_000_000, req)
        .await;
    assert!(res.from_cache);
    assert_eq!(res.description.as_deref(), Some("Existing bio"));
}

#[test]
fn parses_bilibili_play_url_preferring_flac_highest_aac_non_mcdn_and_durl_fallback() {
    let flac_data = json!({
        "code": 0,
        "data": {
            "dash": {
                "duration": 240,
                "flac": {
                    "audio": {
                        "id": 30251,
                        "baseUrl": "https://xy.mcdn.bilivideo.cn/flac.m4s",
                        "backupUrl": ["https://upos-sz-mirrorcos.bilivideo.com/flac.m4s"],
                        "bandwidth": 950000,
                        "codecs": "fLaC",
                        "mimeType": "audio/mp4"
                    }
                },
                "audio": [{
                    "id": 30280,
                    "baseUrl": "https://upos-sz-mirrorcos.bilivideo.com/192.m4s",
                    "bandwidth": 192000
                }]
            }
        }
    });
    let flac = bilibili::parse_play_url_response(&flac_data, 12345).unwrap();
    assert_eq!(flac.quality_id, 30251);
    assert_eq!(flac.quality_label, "Hi-Res FLAC");
    assert_eq!(flac.url, "https://upos-sz-mirrorcos.bilivideo.com/flac.m4s");
    assert_eq!(
        flac.backup_urls,
        vec!["https://xy.mcdn.bilivideo.cn/flac.m4s"]
    );
    assert_eq!(flac.duration_secs, Some(240));

    let aac_data = json!({
        "code": 0,
        "data": {
            "dash": {
                "duration": 180,
                "audio": [
                    { "id": 30216, "baseUrl": "https://upos.bilivideo.com/64.m4s", "bandwidth": 64000 },
                    { "id": 30280, "baseUrl": "https://upos.bilivideo.com/192.m4s", "bandwidth": 192000 },
                    { "id": 30232, "baseUrl": "https://upos.bilivideo.com/132.m4s", "bandwidth": 132000 }
                ]
            }
        }
    });
    let aac = bilibili::parse_play_url_response(&aac_data, 99).unwrap();
    assert_eq!(aac.quality_id, 30280);
    assert_eq!(aac.quality_label, "192 kbps");
    assert_eq!(aac.url, "https://upos.bilivideo.com/192.m4s");

    let durl_data = json!({
        "code": 0,
        "data": {
            "timelength": 150000,
            "durl": [{ "url": "https://upos.bilivideo.com/legacy.mp4" }]
        }
    });
    let durl = bilibili::parse_play_url_response(&durl_data, 77).unwrap();
    assert_eq!(durl.quality_label, "MP4");
    assert_eq!(durl.url, "https://upos.bilivideo.com/legacy.mp4");
    assert_eq!(durl.duration_secs, Some(150));
}

#[test]
fn parses_bilibili_auth_cookies_and_nav_status() {
    use super::providers::bilibili_auth::{parse_cookie_from_headers_and_url, parse_nav_status};
    use reqwest::header::{HeaderMap, HeaderValue, SET_COOKIE};

    let mut headers = HeaderMap::new();
    headers.append(
        SET_COOKIE,
        HeaderValue::from_static("SESSDATA=abc%2C123; Path=/; HttpOnly"),
    );
    headers.append(
        SET_COOKIE,
        HeaderValue::from_static("bili_jct=csrf1; Path=/"),
    );
    let cookie = parse_cookie_from_headers_and_url(
        &headers,
        "https://passport.biligame.com/crossDomain?DedeUserID=42&bili_jct=ignored&sid=s9",
    );
    assert_eq!(
        cookie,
        "SESSDATA=abc%2C123; bili_jct=csrf1; DedeUserID=42; sid=s9"
    );

    let vip_nav = json!({
        "data": {
            "isLogin": true,
            "uname": "BiliUser",
            "mid": 42,
            "face": "http://i0.hdslb.com/bfs/face/a.jpg",
            "vipStatus": 1,
            "vip_label": { "text": "年度大会员" }
        }
    });
    let vip = parse_nav_status(&vip_nav);
    assert!(vip.logged_in);
    assert!(vip.is_vip);
    assert_eq!(vip.username.as_deref(), Some("BiliUser"));
    assert_eq!(vip.vip_label.as_deref(), Some("年度大会员"));
    assert_eq!(
        vip.avatar_url.as_deref(),
        Some("https://i0.hdslb.com/bfs/face/a.jpg")
    );

    let guest_nav = json!({ "data": { "isLogin": false } });
    assert!(!parse_nav_status(&guest_nav).logged_in);
}

#[test]
fn parses_bilibili_related_videos_preserving_order() {
    let data = json!({
        "code": 0,
        "data": [
            {
                "bvid": "BV1second",
                "aid": 2,
                "cid": 22,
                "title": "Second 【官方MV】",
                "owner": { "name": "UP Two" },
                "duration": 185,
                "pic": "//i1.hdslb.com/bfs/archive/two.jpg",
                "pubdate": 1704067200,
                "videos": 2
            },
            {
                "bvid": "BV1first",
                "aid": 1,
                "cid": 11,
                "title": "First &amp; Best",
                "owner": { "name": "UP One" },
                "duration": 240,
                "pic": "http://i0.hdslb.com/bfs/archive/one.jpg",
                "pubdate": 1672531200,
                "videos": 1
            }
        ]
    });
    let items = bilibili::parse_related_response(&data);
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].id, "BV1second");
    assert_eq!(items[0].title, "Second");
    assert_eq!(items[0].artists, vec!["UP Two"]);
    assert_eq!(items[0].duration_ms, Some(185_000));
    assert_eq!(
        items[0].cover_url.as_deref(),
        Some("https://i1.hdslb.com/bfs/archive/two.jpg")
    );
    assert_eq!(items[0].year, Some(2024));
    assert_eq!(items[0].page_count, Some(2));
    assert_eq!(items[1].id, "BV1first");
    assert_eq!(items[1].title, "First & Best");
    assert_eq!(
        items[1].cover_url.as_deref(),
        Some("https://i0.hdslb.com/bfs/archive/one.jpg")
    );
    assert_eq!(items[1].year, Some(2023));
}

#[test]
fn parses_aliases_scores_translated_queries_and_picks_followup_query() {
    use super::{find_missed_platforms, pick_alternate_search_query, score_track_against_queries};

    let wy_json = json!({
        "result": {
            "songCount": 1,
            "songs": [{
                "id": 12345,
                "name": "ラビットホール",
                "tns": ["兔子洞"],
                "alia": ["Rabbit Hole"],
                "ar": [{ "id": 1, "name": "DECO*27" }],
                "al": { "id": 1, "name": "Single" },
                "dt": 158000
            }]
        }
    });
    let (mut wy, _) = netease::parse_search_response(&wy_json);
    assert_eq!(wy[0].aliases, vec!["兔子洞", "Rabbit Hole"]);

    let qq_json = json!({
        "meta": { "sum": 1 },
        "body": {
            "item_song": [{
                "id": 67890,
                "mid": "001abc",
                "name": "千本桜",
                "subtitle": "千本樱",
                "singer": [{ "mid": "001", "name": "黒うさP" }],
                "album": { "name": "Single", "mid": "001al" },
                "interval": 244
            }]
        }
    });
    let (tx, _) = qq::parse_search_response(&qq_json);
    assert_eq!(tx[0].aliases, vec!["千本樱"]);

    // Translated query scores 1.0 against official Japanese title via alias
    let trans_score = score_track_against_queries(&wy[0], &["兔子洞".into()]);
    assert!(
        trans_score >= 0.99,
        "expected alias match >= 0.99, got {trans_score}"
    );
    wy[0].score = Some(trans_score);

    // Follow-up query picks the original Japanese title for missed platforms
    assert_eq!(
        pick_alternate_search_query("兔子洞", &wy).as_deref(),
        Some("ラビットホール")
    );
    let missed = find_missed_platforms(
        &[
            StreamingPlatform::Wy,
            StreamingPlatform::Tx,
            StreamingPlatform::Kg,
        ],
        &wy,
    );
    assert_eq!(missed, vec![StreamingPlatform::Tx, StreamingPlatform::Kg]);
}

#[test]
fn parses_netease_simisong_legacy_and_modern_schemas_with_full_metadata() {
    // Legacy simiSong schema uses artists/album/duration/position/hMusic instead of ar/al/dt/no/h.
    let legacy_simi = json!({
        "id": 186016,
        "name": "晴天",
        "artists": [{ "id": 6452, "name": "周杰伦" }],
        "album": {
            "id": 18905,
            "name": "叶惠美",
            "picUrl": "http://p1.music.126.net/cover.jpg",
            "publishTime": 1059580800000i64
        },
        "duration": 269000,
        "position": 3,
        "hMusic": { "bitrate": 320000 }
    });
    let track = netease::parse_song_value(&legacy_simi).expect("legacy simiSong should parse");
    assert_eq!(track.duration_ms, Some(269_000));
    assert_eq!(track.artists, vec!["周杰伦"]);
    assert_eq!(track.artist_ids, vec!["6452"]);
    assert_eq!(track.album.as_deref(), Some("叶惠美"));
    assert_eq!(track.album_id.as_deref(), Some("18905"));
    assert_eq!(track.track_number, Some(3));
    assert_eq!(track.year, Some(2003));
    assert_eq!(track.release_date.as_deref(), Some("2003-07-30"));
    assert!(track
        .cover_url
        .as_deref()
        .is_some_and(|u| u.starts_with("https://")));
    assert_eq!(track.qualities.len(), 1);

    // Zero duration is filtered to None rather than producing Some(0).
    let zero_dur = json!({
        "id": 1,
        "name": "Zero",
        "ar": [{ "id": 2, "name": "Artist" }],
        "dt": 0
    });
    assert_eq!(
        netease::parse_song_value(&zero_dur).unwrap().duration_ms,
        None
    );

    // Album parser populates artists, genres, description, release_date, song_count.
    let wy_album = json!({
        "id": 18905,
        "name": "叶惠美",
        "artist": { "id": 6452, "name": "周杰伦" },
        "picUrl": "http://p1.music.126.net/cover.jpg",
        "publishTime": 1059580800000i64,
        "size": 11,
        "company": "阿尔发音乐",
        "description": "经典华语专辑",
        "subType": "Mandopop",
        "type": "专辑"
    });
    let parsed_album = netease::parse_album_value(&wy_album).unwrap();
    assert_eq!(parsed_album.artists, vec!["周杰伦"]);
    assert_eq!(parsed_album.genres, vec!["Mandopop"]);
    assert_eq!(parsed_album.description.as_deref(), Some("经典华语专辑"));
    assert_eq!(parsed_album.release_date.as_deref(), Some("2003-07-30"));
    assert_eq!(parsed_album.song_count, Some(11));
}

#[test]
fn parses_qq_migu_kugou_kuwo_bilibili_and_external_metadata_parity() {
    // QQ: songInfo wrapper + legacy keys + interval=0 filtered
    let qq_wrapped = json!({
        "songInfo": {
            "songmid": "0039MnYb0qxYhV",
            "songid": 97773,
            "songname": "晴天",
            "singer": [{ "mid": "0025NhlN2yWrP4", "name": "周杰伦" }],
            "albummid": "000MkMni19ClKG",
            "albumname": "叶惠美",
            "interval": 269,
            "index_album": 3,
            "time_public": "2003-07-31",
            "genre": "Pop/Rock"
        }
    });
    let qq_track = qq::parse_song_value(&qq_wrapped).unwrap();
    assert_eq!(qq_track.id, "0039MnYb0qxYhV");
    assert_eq!(qq_track.duration_ms, Some(269_000));
    assert_eq!(qq_track.album.as_deref(), Some("叶惠美"));
    assert_eq!(qq_track.album_id.as_deref(), Some("000MkMni19ClKG"));
    assert_eq!(qq_track.release_date.as_deref(), Some("2003-07-31"));
    assert_eq!(qq_track.genres, vec!["Pop", "Rock"]);

    let qq_zero = json!({ "mid": "001", "name": "EmptyDur", "interval": 0 });
    assert_eq!(qq::parse_song_value(&qq_zero).unwrap().duration_ms, None);

    // Migu: duration_ms from length/duration, release_date, track_number, genres
    let mg_data = json!({
        "songResultData": {
            "totalCount": "1",
            "result": [{
                "id": "100",
                "copyrightId": "CP100",
                "name": "Dawn",
                "singers": [{ "id": "S1", "name": "Mina" }],
                "albums": [{ "id": "A1", "name": "First" }],
                "length": "04:29",
                "trackNo": 2,
                "publishDate": "2021-01-15",
                "tags": ["Electronic", "Pop"]
            }]
        }
    });
    let (mg, _) = migu::parse_search_response(&mg_data);
    assert_eq!(mg[0].duration_ms, Some(269_000));
    assert_eq!(mg[0].artist_ids, vec!["S1"]);
    assert_eq!(mg[0].track_number, Some(2));
    assert_eq!(mg[0].release_date.as_deref(), Some("2021-01-15"));
    assert_eq!(mg[0].genres, vec!["Electronic", "Pop"]);

    // Kuwo: multi-delimiter artist splitting + DURATION=0 filtered
    let kw_data = json!({
        "TOTAL": "2",
        "abslist": [
            {
                "MUSICRID": "MUSIC_1",
                "SONGNAME": "Collab",
                "ARTIST": "A &amp; B、C,D",
                "ALBUM": "Album",
                "DURATION": "210",
                "TRACK": "4",
                "GENRE": "Rock",
                "RELEASEDATE": "2022-08-01"
            },
            {
                "MUSICRID": "MUSIC_2",
                "SONGNAME": "Zero",
                "ARTIST": "Solo",
                "DURATION": "0"
            }
        ]
    });
    let (kw, _) = kuwo::parse_search_response(&kw_data);
    assert_eq!(kw[0].artists, vec!["A", "B", "C", "D"]);
    assert_eq!(kw[0].duration_ms, Some(210_000));
    assert_eq!(kw[0].track_number, Some(4));
    assert_eq!(kw[0].genres, vec!["Rock"]);
    assert_eq!(kw[0].release_date.as_deref(), Some("2022-08-01"));
    assert_eq!(kw[1].duration_ms, None);

    // Kugou: full metadata + Duration=0 filtered
    let kg_data = json!({
        "data": {
            "total": 1,
            "lists": [{
                "FileHash": "H1",
                "SongName": "Sky",
                "Singers": [{ "id": 42, "name": "Haru" }],
                "AlbumName": "Horizon",
                "AlbumID": "99",
                "Duration": 185,
                "Track": 5,
                "Genre": "Indie",
                "PublishTime": "2023-03-10"
            }]
        }
    });
    let (kg, _) = kugou::parse_search_response(&kg_data);
    assert_eq!(kg[0].duration_ms, Some(185_000));
    assert_eq!(kg[0].artist_ids, vec!["42"]);
    assert_eq!(kg[0].track_number, Some(5));
    assert_eq!(kg[0].genres, vec!["Indie"]);
    assert_eq!(kg[0].release_date.as_deref(), Some("2023-03-10"));

    // Bilibili: year & release_date from pubdate, description & genres
    let bili_data = json!({
        "data": {
            "page": 1,
            "numPages": 1,
            "result": [{
                "bvid": "BV1test",
                "title": "Song",
                "author": "Uploader",
                "mid": 77,
                "duration": "3:15",
                "pubdate": 1704067200,
                "description": "Live acoustic cover",
                "tag": "Acoustic,Folk",
                "pic": "//i0.hdslb.com/bfs/archive/x.jpg"
            }]
        }
    });
    let (bili, _) = bilibili::parse_search_response(&bili_data);
    assert_eq!(bili[0].year, Some(2024));
    assert_eq!(bili[0].release_date.as_deref(), Some("2024-01-01"));
    assert_eq!(bili[0].artist_ids, vec!["77"]);
    assert_eq!(bili[0].description.as_deref(), Some("Live acoustic cover"));
    assert_eq!(bili[0].genres, vec!["Acoustic", "Folk"]);

    // MusicBrainz: artist, album, song parity
    let mb_artist = external::parse_musicbrainz_artist(&json!({
        "artists": [{
            "id": "mb-a1",
            "disambiguation": "Japanese pop duo",
            "area": { "name": "Japan" },
            "life-span": { "begin": "2019" },
            "tags": [{ "name": "j-pop" }]
        }]
    }))
    .unwrap();
    assert_eq!(mb_artist.mbz_id.as_deref(), Some("mb-a1"));
    assert!(mb_artist
        .description
        .as_deref()
        .is_some_and(|d| d.contains("Japanese pop duo") && d.contains("Japan")));
    assert_eq!(mb_artist.genres, vec!["j-pop"]);

    let mb_album = external::parse_musicbrainz_album(&json!({
        "release-groups": [{
            "id": "mb-rg1",
            "title": "THE BOOK",
            "first-release-date": "2021-01-06",
            "count": 9,
            "artist-credit": [{ "name": "YOASOBI" }],
            "releases": [{ "track-count": 9, "label-info": [{ "label": { "name": "Sony Music" } }] }],
            "tags": [{ "name": "j-pop", "count": 5 }]
        }]
    }))
    .unwrap();
    assert_eq!(mb_album.album_name.as_deref(), Some("THE BOOK"));
    assert_eq!(mb_album.artists, vec!["YOASOBI"]);
    assert_eq!(mb_album.track_count, Some(9));
    assert_eq!(mb_album.record_label.as_deref(), Some("Sony Music"));
    assert_eq!(mb_album.year, Some(2021));

    let (mb_song, _) = external::parse_musicbrainz_song(&json!({
        "recordings": [{
            "id": "mb-rec1",
            "first-release-date": "2019-12-15",
            "artist-credit": [{ "name": "YOASOBI" }],
            "releases": [{
                "title": "THE BOOK",
                "media": [{ "track": [{ "number": "2" }] }]
            }],
            "tags": [{ "name": "j-pop", "count": 3 }]
        }]
    }))
    .unwrap();
    assert_eq!(mb_song.artists, vec!["YOASOBI"]);
    assert_eq!(mb_song.album_name.as_deref(), Some("THE BOOK"));
    assert_eq!(mb_song.track_number, Some(2));

    // Last.fm: album, song, and similar artists source tag
    let lfm_album = external::parse_lastfm_enrich(
        &json!({
            "album": {
                "name": "THE BOOK",
                "artist": "YOASOBI",
                "wiki": { "published": "06 Jan 2021, 00:00", "summary": "Debut EP" },
                "tracks": { "track": [{ "name": "Epilogue", "@attr": { "rank": "1" } }] },
                "tags": { "tag": [{ "name": "j-pop" }] },
                "image": [{ "#text": "https://img.lfm/cover.jpg" }]
            }
        }),
        "album",
    )
    .unwrap();
    assert_eq!(lfm_album.album_name.as_deref(), Some("THE BOOK"));
    assert_eq!(lfm_album.artists, vec!["YOASOBI"]);
    assert_eq!(lfm_album.year, Some(2021));
    assert_eq!(lfm_album.track_count, Some(1));
    assert_eq!(lfm_album.track_numbers.get("epilogue"), Some(&1));

    let lfm_sim = external::parse_lastfm_similar_artists(
        &json!({
            "similarartists": {
                "artist": [{ "name": "Yorushika", "url": "https://last.fm/music/Yorushika" }]
            }
        }),
        5,
    );
    assert_eq!(lfm_sim.len(), 1);
    assert_eq!(lfm_sim[0].source.as_deref(), Some("lastfm"));
}

#[test]
fn track_richness_and_sparse_repair_fill_missing_metadata() {
    use super::discover::{repair_track_from_candidate, track_richness};

    let sparse = StreamingTrack {
        platform: StreamingPlatform::Wy,
        id: "1".into(),
        title: "晴天".into(),
        clean_title: "晴天".into(),
        aliases: Vec::new(),
        artists: Vec::new(),
        artist_ids: Vec::new(),
        album: None,
        album_id: None,
        duration_ms: None,
        cover_url: None,
        year: None,
        release_date: None,
        track_number: None,
        genres: Vec::new(),
        description: None,
        qualities: Vec::new(),
        page_count: None,
        web_url: None,
        extra: Value::Null,
        score: None,
    };
    let rich = StreamingTrack {
        artists: vec!["周杰伦".into()],
        artist_ids: vec!["6452".into()],
        album: Some("叶惠美".into()),
        album_id: Some("18905".into()),
        duration_ms: Some(269_000),
        cover_url: Some("https://example.com/c.jpg".into()),
        year: Some(2003),
        genres: vec!["Pop".into()],
        ..sparse.clone()
    };
    assert!(track_richness(&rich) > track_richness(&sparse));

    let mut repaired = sparse;
    repair_track_from_candidate(&mut repaired, rich);
    assert_eq!(repaired.duration_ms, Some(269_000));
    assert_eq!(repaired.artists, vec!["周杰伦"]);
    assert_eq!(repaired.album.as_deref(), Some("叶惠美"));
    assert_eq!(repaired.genres, vec!["Pop"]);
}

#[test]
fn platform_can_contribute_queries_missing_descriptions_on_all_active_providers() {
    use super::metadata::platform_can_contribute;

    let img_only = EnrichedMetadata {
        image_url: Some("https://example.com/a.jpg".into()),
        ..Default::default()
    };
    let missing_desc = vec!["description".into()];
    for p in ["wy", "tx", "kg", "kw", "mg", "lastfm", "musicbrainz"] {
        assert!(
            platform_can_contribute("artist", p, &img_only, &missing_desc),
            "platform {p} should contribute when description is missing"
        );
    }
}

#[tokio::test]
async fn cached_genres_batch_reads_sqlite_without_network_and_respects_empty_platforms() {
    use super::StreamingService;
    use music_local_store::{MetadataCacheEntry, Store};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("genres-batch.sqlite")).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let req = MetadataEnrichRequest {
        entity_type: "song".into(),
        name: "晴天".into(),
        artist: Some("周杰伦".into()),
        duration_ms: Some(269_000),
        enabled_platforms: vec!["wy".into(), "tx".into()],
        ..Default::default()
    };
    let key = build_cache_key(&req);
    let payload = serde_json::to_string(&EnrichedMetadata {
        genres: vec!["华语流行".into(), "Rock".into()],
        genres_checked: true,
        source_platform: Some("wy".into()),
        ..Default::default()
    })
    .unwrap();
    store
        .put_metadata_cache(&MetadataCacheEntry {
            cache_key: key,
            entity_type: "song".into(),
            source_platform: Some("wy".into()),
            byte_size: payload.len() as i64,
            payload_json: payload,
            status: "hit".into(),
            fetched_at: now - 1_000,
            accessed_at: now - 1_000,
            expires_at: now + 60_000,
        })
        .unwrap();

    let svc = StreamingService::new(Arc::new(Mutex::new(Some(store))));
    let res = svc.cached_genres_batch(MetadataCachedGenresRequest {
        items: vec![
            MetadataCachedGenresItem {
                name: "晴天".into(),
                artist: Some("周杰伦".into()),
                duration_ms: Some(269_000),
                enabled_platforms: vec!["tx".into(), "wy".into()],
            },
            MetadataCachedGenresItem {
                name: "晴天".into(),
                artist: Some("周杰伦".into()),
                duration_ms: Some(269_000),
                enabled_platforms: Vec::new(),
            },
            MetadataCachedGenresItem {
                name: "Unknown".into(),
                artist: None,
                duration_ms: None,
                enabled_platforms: vec!["wy".into()],
            },
        ],
    });
    assert_eq!(res.items.len(), 3);
    assert_eq!(res.items[0], vec!["mandopop", "rock"]);
    assert!(res.items[1].is_empty());
    assert!(res.items[2].is_empty());
}

#[tokio::test]
async fn genres_checked_cache_hit_reenriches_once_when_missing_genres() {
    use super::metadata::EnrichmentCoordinator;
    use music_local_store::{MetadataCacheEntry, Store};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::sync::Semaphore;

    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("genres-checked.sqlite")).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let req = MetadataEnrichRequest {
        entity_type: "song".into(),
        name: "CachedSong".into(),
        artist: Some("Artist".into()),
        duration_ms: Some(200_000),
        missing_fields: vec!["genres".into()],
        enabled_platforms: vec!["wy".into()],
        ..Default::default()
    };
    let key = build_cache_key(&req);
    let payload = serde_json::to_string(&EnrichedMetadata {
        image_url: Some("https://example.com/a.jpg".into()),
        queried_platforms: vec!["wy".into()],
        genres_checked: false,
        ..Default::default()
    })
    .unwrap();
    store
        .put_metadata_cache(&MetadataCacheEntry {
            cache_key: key.clone(),
            entity_type: "song".into(),
            source_platform: Some("wy".into()),
            byte_size: payload.len() as i64,
            payload_json: payload,
            status: "hit".into(),
            fetched_at: now - 1_000,
            accessed_at: now - 1_000,
            expires_at: now + 60_000,
        })
        .unwrap();

    let coordinator = EnrichmentCoordinator::default();
    let shared_store = Arc::new(Mutex::new(Some(store)));
    let gate = Arc::new(Semaphore::new(2));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(10))
        .build()
        .unwrap();

    // First call sees genres_checked == false -> attempts targeted check and marks genres_checked = true.
    let first = coordinator
        .enrich(&client, &shared_store, &gate, 10_000_000, req.clone())
        .await;
    assert!(!first.from_cache);
    assert!(first.genres_checked);
    assert_eq!(
        first.image_url.as_deref(),
        Some("https://example.com/a.jpg")
    );

    // Second call sees genres_checked == true -> returns straight from cache.
    let second = coordinator
        .enrich(&client, &shared_store, &gate, 10_000_000, req)
        .await;
    assert!(second.from_cache);
    assert!(second.genres_checked);
}

#[tokio::test]
async fn bilibili_artist_detail_albums_and_album_detail_never_fail() {
    use super::discover::{fetch_album_detail, fetch_artist_albums, fetch_artist_detail};

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(10))
        .build()
        .unwrap();

    let detail = fetch_artist_detail(
        &client,
        StreamingArtistDetailRequest {
            platform: Some(StreamingPlatform::Bili),
            artist_id: Some("12345".into()),
            name: "BiliCreator".into(),
            platforms: Some(vec![StreamingPlatform::Bili]),
            lastfm_api_key: None,
            limit: 10,
        },
        None,
    )
    .await;
    assert!(detail.errors.is_empty());
    assert!(detail.albums.is_empty());
    assert_eq!(detail.artist.platform, StreamingPlatform::Bili);

    let albums = fetch_artist_albums(
        &client,
        StreamingArtistAlbumsRequest {
            platform: Some(StreamingPlatform::Bili),
            artist_id: Some("12345".into()),
            name: "BiliCreator".into(),
            platforms: Some(vec![StreamingPlatform::Bili]),
            limit: 10,
        },
    )
    .await;
    assert!(albums.errors.is_empty());
    assert!(albums.items.is_empty());

    let album_detail = fetch_album_detail(
        &client,
        StreamingAlbumDetailRequest {
            platform: StreamingPlatform::Bili,
            album_id: "BV1xx411c7mD".into(),
            name: Some("Video".into()),
            artist: Some("BiliCreator".into()),
            platforms: None,
            lastfm_api_key: None,
        },
        None,
    )
    .await;
    assert!(album_detail.errors.is_empty());
    assert_eq!(album_detail.album.platform, StreamingPlatform::Bili);
}

#[test]
fn netease_mixed_modern_legacy_song_and_album_fallback() {
    // NetEase mixed modern/legacy: empty ar/al or zero dt/no/publishTime must fall back to legacy fields.
    let wy_mixed = json!({
        "id": 186016,
        "name": "晴天",
        "ar": [],
        "artists": [{ "id": 6452, "name": "周杰伦" }],
        "al": {},
        "album": {
            "id": 18905,
            "name": "叶惠美",
            "picUrl": "http://p1.music.126.net/cover.jpg",
            "publishTime": 1059580800000i64
        },
        "dt": 0,
        "duration": 269000,
        "no": 0,
        "position": 3,
        "publishTime": 0
    });
    let wy_track = netease::parse_song_value(&wy_mixed).unwrap();
    assert_eq!(wy_track.duration_ms, Some(269_000));
    assert_eq!(wy_track.artists, vec!["周杰伦"]);
    assert_eq!(wy_track.album.as_deref(), Some("叶惠美"));
    assert_eq!(wy_track.track_number, Some(3));
    assert_eq!(wy_track.year, Some(2003));

    // NetEase album: subType="录音室版" (filtered) must not shadow valid genre="Mandopop".
    let wy_album = netease::parse_album_value(&json!({
        "id": 18905,
        "name": "叶惠美",
        "subType": "录音室版",
        "genre": "Mandopop"
    }))
    .unwrap();
    assert_eq!(wy_album.genres, vec!["Mandopop"]);
}

#[test]
fn qq_parses_genre_object_and_array_and_empty_singer() {
    let qq_obj_genre = qq::parse_song_value(&json!({
        "songInfo": {
            "mid": "001",
            "name": "TrackA",
            "singer": [{ "mid": "m1", "name": "A" }, { "mid": "m2", "name": "B" }],
            "interval": 200,
            "genre": { "id": 1, "name": "Pop" }
        }
    }))
    .unwrap();
    assert_eq!(qq_obj_genre.artists, vec!["A", "B"]);
    assert_eq!(qq_obj_genre.genres, vec!["Pop"]);

    let qq_arr_genre = qq::parse_song_value(&json!({
        "mid": "002",
        "name": "TrackB",
        "singer": [],
        "interval": 0,
        "genre": ["Rock", { "name": "Indie" }]
    }))
    .unwrap();
    assert!(qq_arr_genre.artists.is_empty());
    assert_eq!(qq_arr_genre.duration_ms, None);
    assert_eq!(qq_arr_genre.genres, vec!["Rock", "Indie"]);
}

#[test]
fn migu_parses_length_when_duration_is_zero_or_empty() {
    let mg_fallback = migu::parse_song_value(&json!({
        "id": "m1",
        "name": "FallbackDur",
        "duration": 0,
        "length": "04:15"
    }))
    .unwrap();
    assert_eq!(mg_fallback.duration_ms, Some(255_000));

    let mg_empty = migu::parse_song_value(&json!({
        "id": "m2",
        "name": "EmptyDur",
        "duration": "",
        "length": 255
    }))
    .unwrap();
    assert_eq!(mg_empty.duration_ms, Some(255_000));
}

#[test]
fn kuwo_parses_numeric_album_id_and_bilibili_zero_pubdate() {
    let kw_num_album = kuwo::parse_song_value(&json!({
        "MUSICRID": "MUSIC_9",
        "SONGNAME": "Multi",
        "ARTIST": "A、B & C",
        "ALBUM": "Al",
        "ALBUMID": 12345,
        "DURATION": 180
    }))
    .unwrap();
    assert_eq!(kw_num_album.artists, vec!["A", "B", "C"]);
    assert_eq!(kw_num_album.album_id.as_deref(), Some("12345"));

    let (bili_zero, _) = bilibili::parse_search_response(&json!({
        "data": {
            "page": 1,
            "numPages": 1,
            "result": [{
                "bvid": "BV1zero",
                "title": "ZeroPubdate",
                "author": "UP",
                "duration": "03:00",
                "pubdate": 0
            }]
        }
    }));
    assert_eq!(bili_zero[0].year, None);
    assert_eq!(bili_zero[0].release_date, None);
}

#[test]
fn lastfm_whitespace_releasedate_and_empty_image_fallback() {
    let lfm_song = external::parse_lastfm_enrich(
        &json!({
            "track": {
                "name": "Song",
                "releasedate": "   ",
                "wiki": { "published": "06 Jan 2021, 00:00", "summary": "Info" },
                "image": [],
                "album": {
                    "title": "Album",
                    "image": [{ "#text": "https://img.lfm/cover.jpg" }]
                }
            }
        }),
        "song",
    )
    .unwrap();
    assert_eq!(lfm_song.year, Some(2021));
    assert_eq!(
        lfm_song.image_url.as_deref(),
        Some("https://img.lfm/cover.jpg")
    );
}

#[tokio::test]
async fn cached_genres_batch_drops_noise_tags_from_cache() {
    use super::StreamingService;
    use music_local_store::{MetadataCacheEntry, Store};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("noise-genres.sqlite")).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;

    let noise_req = MetadataEnrichRequest {
        entity_type: "song".into(),
        name: "NoiseSong".into(),
        artist: Some("Artist".into()),
        duration_ms: Some(180_000),
        enabled_platforms: vec!["wy".into()],
        ..Default::default()
    };
    let noise_payload = serde_json::to_string(&EnrichedMetadata {
        genres: vec!["seen live".into(), "2010s".into(), "流行".into()],
        genres_checked: true,
        ..Default::default()
    })
    .unwrap();
    store
        .put_metadata_cache(&MetadataCacheEntry {
            cache_key: build_cache_key(&noise_req),
            entity_type: "song".into(),
            source_platform: Some("wy".into()),
            byte_size: noise_payload.len() as i64,
            payload_json: noise_payload,
            status: "hit".into(),
            fetched_at: now - 1_000,
            accessed_at: now - 1_000,
            expires_at: now + 60_000,
        })
        .unwrap();

    let svc = StreamingService::new(Arc::new(Mutex::new(Some(store))));
    let batch = svc.cached_genres_batch(MetadataCachedGenresRequest {
        items: vec![
            MetadataCachedGenresItem {
                name: "NoiseSong".into(),
                artist: Some("Artist".into()),
                duration_ms: Some(180_000),
                enabled_platforms: vec!["wy".into()],
            },
            MetadataCachedGenresItem {
                name: "Missing".into(),
                artist: None,
                duration_ms: None,
                enabled_platforms: vec!["wy".into()],
            },
        ],
    });
    assert_eq!(batch.items[0], vec!["pop"]);
    assert!(batch.items[1].is_empty());
}

#[tokio::test]
async fn enrich_upgrades_genres_checked_false_with_multiple_missing_fields() {
    use super::metadata::EnrichmentCoordinator;
    use music_local_store::{MetadataCacheEntry, Store};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::sync::Semaphore;

    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("upgrade-genres.sqlite")).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;

    let upgrade_req = MetadataEnrichRequest {
        entity_type: "song".into(),
        name: "UpgradeSong".into(),
        artist: Some("Artist".into()),
        duration_ms: Some(210_000),
        missing_fields: vec!["genres".into(), "description".into()],
        enabled_platforms: vec!["wy".into()],
        ..Default::default()
    };
    let upgrade_payload = serde_json::to_string(&EnrichedMetadata {
        image_url: Some("https://example.com/a.jpg".into()),
        queried_platforms: vec!["wy".into()],
        genres_checked: false,
        ..Default::default()
    })
    .unwrap();
    store
        .put_metadata_cache(&MetadataCacheEntry {
            cache_key: build_cache_key(&upgrade_req),
            entity_type: "song".into(),
            source_platform: Some("wy".into()),
            byte_size: upgrade_payload.len() as i64,
            payload_json: upgrade_payload,
            status: "hit".into(),
            fetched_at: now - 1_000,
            accessed_at: now - 1_000,
            expires_at: now + 60_000,
        })
        .unwrap();

    let shared_store = Arc::new(Mutex::new(Some(store)));
    let coordinator = EnrichmentCoordinator::default();
    let gate = Arc::new(Semaphore::new(2));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(10))
        .build()
        .unwrap();
    let upgraded = coordinator
        .enrich(&client, &shared_store, &gate, 10_000_000, upgrade_req)
        .await;
    assert!(!upgraded.from_cache);
    assert!(upgraded.genres_checked);
}

#[tokio::test]
async fn platform_timeout_enforces_per_platform_and_total_budgets() {
    use super::metadata::{remaining_budget, run_with_platform_timeout};
    use std::time::Duration;
    use tokio::time::Instant;

    let fast =
        run_with_platform_timeout(Duration::from_secs(2), Duration::from_millis(50), async {
            Some(42_u32)
        })
        .await;
    assert_eq!(fast, Some(42));

    let per_platform_expired =
        run_with_platform_timeout(Duration::from_secs(5), Duration::from_millis(25), async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            Some(7_u32)
        })
        .await;
    assert_eq!(per_platform_expired, None);

    let remaining_expired =
        run_with_platform_timeout(Duration::from_millis(25), Duration::from_secs(5), async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            Some(9_u32)
        })
        .await;
    assert_eq!(remaining_expired, None);

    let start = Instant::now();
    let deadline = start + Duration::from_millis(100);
    assert_eq!(
        remaining_budget(deadline, start),
        Duration::from_millis(100)
    );
    assert_eq!(
        remaining_budget(deadline, deadline + Duration::from_millis(50)),
        Duration::ZERO
    );
    let zero_budget = run_with_platform_timeout(Duration::ZERO, Duration::from_secs(1), async {
        Some(1_u32)
    })
    .await;
    assert_eq!(zero_budget, None);
}

#[test]
fn cache_write_throttles_pruning_and_prunes_when_scheduled() {
    use super::metadata::{should_prune_on_write, write_cache_with_prune, PRUNE_EVERY_N_WRITES};
    use music_local_store::Store;
    use parking_lot::Mutex;
    use std::sync::Arc;

    assert!(!should_prune_on_write(1, PRUNE_EVERY_N_WRITES));
    assert!(!should_prune_on_write(
        PRUNE_EVERY_N_WRITES - 1,
        PRUNE_EVERY_N_WRITES
    ));
    assert!(should_prune_on_write(
        PRUNE_EVERY_N_WRITES,
        PRUNE_EVERY_N_WRITES
    ));
    assert!(!should_prune_on_write(
        PRUNE_EVERY_N_WRITES + 1,
        PRUNE_EVERY_N_WRITES
    ));
    assert!(should_prune_on_write(
        PRUNE_EVERY_N_WRITES * 2,
        PRUNE_EVERY_N_WRITES
    ));
    assert!(!should_prune_on_write(32, 0));

    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("prune-throttle.sqlite")).unwrap();
    let shared_store = Arc::new(Mutex::new(Some(store)));
    let make_meta = |i: usize| EnrichedMetadata {
        description: Some(format!("bio-{i}-{}", "x".repeat(400))),
        source_platform: Some("wy".into()),
        ..Default::default()
    };

    // Writes with should_prune=false keep all entries even above budget.
    for i in 0..4 {
        let should_prune = should_prune_on_write((i + 1) as u64, PRUNE_EVERY_N_WRITES);
        assert!(!should_prune);
        write_cache_with_prune(
            &shared_store,
            &format!("meta:v4:artist:test-{i}"),
            "artist",
            &make_meta(i),
            1_000 + i as i64,
            500,
            should_prune,
        );
    }
    let (bytes_before, count_before) = shared_store
        .lock()
        .as_ref()
        .unwrap()
        .metadata_cache_stats()
        .unwrap();
    assert_eq!(count_before, 4);
    assert!(bytes_before > 500);

    // Scheduled prune write trims cache down toward budget.
    assert!(should_prune_on_write(
        PRUNE_EVERY_N_WRITES,
        PRUNE_EVERY_N_WRITES
    ));
    write_cache_with_prune(
        &shared_store,
        "meta:v4:artist:test-prune",
        "artist",
        &make_meta(99),
        2_000,
        500,
        true,
    );
    let (bytes_after, count_after) = shared_store
        .lock()
        .as_ref()
        .unwrap()
        .metadata_cache_stats()
        .unwrap();
    assert!(count_after < count_before);
    assert!(bytes_after < bytes_before);

    // Public write_cache wrapper writes entries reliably.
    super::metadata::write_cache(
        &shared_store,
        "meta:v4:artist:test-direct",
        "artist",
        &make_meta(100),
        3_000,
        10_000,
    );
    let stored = shared_store
        .lock()
        .as_ref()
        .unwrap()
        .get_metadata_cache_swr("meta:v4:artist:test-direct", 3_000, 60_000)
        .unwrap();
    assert!(stored.is_some());
}

use super::clean::normalize_match_text;
use super::genres::normalize_genre;
use super::model::{
    PlatformError, SongAnchorHint, StreamingAlbum, StreamingAlbumDetailRequest,
    StreamingAlbumDetailResponse, StreamingAlbumsResponse, StreamingArtist,
    StreamingArtistAlbumsRequest, StreamingArtistDetailRequest, StreamingArtistDetailResponse,
    StreamingArtistRequest, StreamingArtistsResponse, StreamingPlatform, StreamingSimilarRequest,
    StreamingTrack, StreamingTracksResponse,
};
use super::providers;
use super::song_match::core_song_title;
use futures_util::future::join_all;
use std::collections::{HashMap, HashSet};

fn resolve_targets(platforms: &Option<Vec<StreamingPlatform>>) -> Vec<StreamingPlatform> {
    match platforms {
        Some(list) if !list.is_empty() => list.clone(),
        _ => vec![
            StreamingPlatform::Wy,
            StreamingPlatform::Tx,
            StreamingPlatform::Kw,
            StreamingPlatform::Kg,
            StreamingPlatform::Mg,
        ],
    }
}

fn track_dedupe_key(track: &StreamingTrack) -> String {
    let title = core_song_title(&track.title);
    let artist = track
        .artists
        .first()
        .map(|a| normalize_match_text(a))
        .unwrap_or_default();
    format!("{title}::{artist}")
}

fn artist_dedupe_key(name: &str) -> String {
    normalize_match_text(name)
}

fn same_song(seed: &StreamingSimilarRequest, track: &StreamingTrack) -> bool {
    let seed_title = core_song_title(&seed.title);
    let cand_title = core_song_title(&track.title);
    if seed_title.is_empty() || seed_title != cand_title {
        return false;
    }
    match seed.artist.as_deref().map(normalize_match_text) {
        Some(seed_artist) if !seed_artist.is_empty() => track
            .artists
            .iter()
            .any(|a| normalize_match_text(a) == seed_artist),
        _ => true,
    }
}

pub(crate) fn track_richness(t: &StreamingTrack) -> usize {
    let has_artists = usize::from(!t.artists.is_empty()) * 2;
    let has_duration = usize::from(t.duration_ms.is_some_and(|d| d > 0)) * 2;
    let has_album = usize::from(t.album.as_deref().is_some_and(|a| !a.trim().is_empty())) * 2;
    t.qualities.len() * 2
        + has_artists
        + has_duration
        + has_album
        + usize::from(t.cover_url.is_some())
        + usize::from(t.year.is_some())
        + usize::from(!t.genres.is_empty())
}

pub(crate) fn is_sparse_track(t: &StreamingTrack) -> bool {
    t.platform != StreamingPlatform::Bili
        && (t.duration_ms.is_none_or(|d| d == 0)
            || t.artists.is_empty()
            || t.album.as_deref().is_none_or(|a| a.trim().is_empty()))
}

pub(crate) fn repair_track_from_candidate(track: &mut StreamingTrack, cand: StreamingTrack) {
    if track.duration_ms.is_none_or(|d| d == 0) && cand.duration_ms.is_some_and(|d| d > 0) {
        track.duration_ms = cand.duration_ms;
    }
    if track.artists.is_empty() && !cand.artists.is_empty() {
        track.artists = cand.artists;
        if track.artist_ids.is_empty() {
            track.artist_ids = cand.artist_ids;
        }
    }
    if track.album.as_deref().is_none_or(|a| a.trim().is_empty()) && cand.album.is_some() {
        track.album = cand.album;
        if track.album_id.is_none() {
            track.album_id = cand.album_id;
        }
    }
    if track.cover_url.is_none() {
        track.cover_url = cand.cover_url;
    }
    if track.year.is_none() {
        track.year = cand.year;
    }
    if track.release_date.is_none() {
        track.release_date = cand.release_date;
    }
    if track.track_number.is_none() {
        track.track_number = cand.track_number;
    }
    if track.genres.is_empty() && !cand.genres.is_empty() {
        track.genres = cand.genres;
    }
}

async fn repair_sparse_tracks(client: &reqwest::Client, items: &mut [StreamingTrack]) {
    let futs = items.iter().enumerate().filter_map(|(idx, t)| {
        if !is_sparse_track(t) {
            return None;
        }
        let hint = SongAnchorHint {
            title: t.title.clone(),
            duration_ms: t.duration_ms.filter(|&d| d > 0),
            artist: (!t.artists.is_empty()).then(|| t.artists.join(";")),
            album: t.album.clone(),
        };
        let c = client.clone();
        let platform = t.platform;
        Some(async move {
            let cand = match platform {
                StreamingPlatform::Tx => {
                    match providers::qq::search_and_match_song(&c, &hint).await {
                        Some(m) => Some(m),
                        None => providers::netease::search_and_match_song(&c, &hint).await,
                    }
                }
                _ => match providers::netease::search_and_match_song(&c, &hint).await {
                    Some(m) => Some(m),
                    None => providers::qq::search_and_match_song(&c, &hint).await,
                },
            };
            (idx, cand)
        })
    });
    for (idx, maybe) in join_all(futs).await {
        if let Some(cand) = maybe {
            repair_track_from_candidate(&mut items[idx], cand);
        }
    }
}

fn merge_tracks(items: Vec<StreamingTrack>, limit: usize) -> Vec<StreamingTrack> {
    let mut best: Vec<StreamingTrack> = Vec::new();
    let mut index: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for track in items {
        let key = track_dedupe_key(&track);
        if key == "::" {
            continue;
        }
        if let Some(&pos) = index.get(&key) {
            if track_richness(&track) > track_richness(&best[pos]) {
                best[pos] = track;
            }
        } else {
            index.insert(key, best.len());
            best.push(track);
        }
    }
    best.into_iter().take(limit).collect()
}

pub async fn fetch_similar_songs(
    client: &reqwest::Client,
    req: StreamingSimilarRequest,
    bili_cookie: Option<&str>,
) -> StreamingTracksResponse {
    let limit = req.limit.clamp(1, 50) as usize;
    let source = req
        .platform
        .as_deref()
        .and_then(StreamingPlatform::from_code);
    let targets = resolve_targets(&req.platforms);
    let mut collected = Vec::new();
    let mut errors = Vec::new();

    if source == Some(StreamingPlatform::Bili) {
        if let Some(bvid) = req.track_id.as_deref().filter(|s| !s.trim().is_empty()) {
            match providers::bilibili::fetch_related_videos(client, bvid, bili_cookie).await {
                Ok(items) => collected.extend(items),
                Err(message) => errors.push(PlatformError {
                    platform: StreamingPlatform::Bili,
                    message,
                }),
            }
        }
    }

    let hint = SongAnchorHint {
        title: req.title.clone(),
        duration_ms: req.duration_ms,
        artist: req.artist.clone(),
        album: req.album.clone(),
    };

    // NetEase provides the strongest native simiSong graph; use it directly for wy
    // and as a cross-platform bridge for tx/kw/kg/mg/library songs.
    let allow_wy =
        source == Some(StreamingPlatform::Wy) || targets.contains(&StreamingPlatform::Wy);
    if allow_wy && collected.len() < limit {
        let wy_id = if source == Some(StreamingPlatform::Wy) {
            req.track_id.clone().filter(|s| !s.trim().is_empty())
        } else {
            providers::netease::search_and_match_song(client, &hint)
                .await
                .map(|t| t.id)
        };
        if let Some(id) = wy_id {
            match providers::netease::fetch_similar_songs(client, &id, limit).await {
                Ok(items) => collected.extend(items),
                Err(message) => errors.push(PlatformError {
                    platform: StreamingPlatform::Wy,
                    message,
                }),
            }
        }
    }

    // Fallback/supplement: split multi-artist strings (e.g. "许嵩 · 黄龄") so each artist
    // contributes top songs instead of filtering out solo tracks.
    if collected.len() < limit {
        let artist_names: Vec<String> = req
            .artist
            .as_deref()
            .map(providers::split_artist_names)
            .unwrap_or_default();
        let music_targets: Vec<StreamingPlatform> = targets
            .into_iter()
            .filter(|p| *p != StreamingPlatform::Bili)
            .collect();
        if !artist_names.is_empty() && !music_targets.is_empty() {
            let per_artist_limit = limit.div_ceil(artist_names.len()).max(15) as u32;
            let artist_futs = artist_names.into_iter().map(|artist_name| {
                let c = client.clone();
                let plats = music_targets.clone();
                async move {
                    fetch_artist_top_songs(
                        &c,
                        StreamingArtistRequest {
                            name: artist_name,
                            platforms: Some(plats),
                            limit: per_artist_limit,
                            lastfm_api_key: None,
                        },
                    )
                    .await
                }
            });
            for artist_res in join_all(artist_futs).await {
                collected.extend(artist_res.items);
                if collected.is_empty() {
                    errors.extend(artist_res.errors);
                }
            }
        }
    }

    for track in &mut collected {
        normalize_track_artists(track);
    }

    let filtered: Vec<StreamingTrack> = collected
        .into_iter()
        .filter(|t| !same_song(&req, t))
        .collect();
    let mut items = merge_tracks(filtered, limit);
    repair_sparse_tracks(client, &mut items).await;
    if !items.is_empty() {
        errors.clear();
    }
    StreamingTracksResponse { items, errors }
}

fn normalize_track_artists(track: &mut StreamingTrack) {
    if track.artists.is_empty() {
        return;
    }
    let needs_split = track
        .artists
        .iter()
        .any(|a| a.contains(";;") || a.contains(';') || a.contains('；'));
    if !needs_split {
        return;
    }
    let mut expanded = Vec::new();
    for raw in &track.artists {
        for part in providers::split_artist_names(raw) {
            if !expanded
                .iter()
                .any(|x: &String| x.eq_ignore_ascii_case(&part))
            {
                expanded.push(part);
            }
        }
    }
    if !expanded.is_empty() {
        track.artists = expanded;
    }
}

pub async fn fetch_artist_top_songs(
    client: &reqwest::Client,
    req: StreamingArtistRequest,
) -> StreamingTracksResponse {
    let name = req.name.trim().to_string();
    let limit = req.limit.clamp(1, 40) as usize;
    if name.is_empty() {
        return StreamingTracksResponse {
            items: Vec::new(),
            errors: Vec::new(),
        };
    }
    let targets = resolve_targets(&req.platforms);
    let futs = targets
        .into_iter()
        .filter(|p| *p != StreamingPlatform::Bili)
        .map(|platform| {
            let c = client.clone();
            let n = name.clone();
            async move {
                let res = match platform {
                    StreamingPlatform::Wy => {
                        providers::netease::fetch_artist_top_songs(&c, &n, limit).await
                    }
                    StreamingPlatform::Tx => {
                        providers::qq::fetch_artist_top_songs(&c, &n, limit).await
                    }
                    StreamingPlatform::Kw => providers::kuwo::search_songs(&c, &n, 1, limit as u32)
                        .await
                        .map(|(items, _)| items),
                    StreamingPlatform::Kg => {
                        providers::kugou::fetch_artist_top_songs(&c, None, &n, limit).await
                    }
                    StreamingPlatform::Mg => providers::migu::search_songs(&c, &n, 1, limit as u32)
                        .await
                        .map(|(items, _)| items),
                    StreamingPlatform::Bili => Ok(Vec::new()),
                };
                (platform, res)
            }
        });
    let results = join_all(futs).await;
    let mut primary = Vec::new();
    let mut secondary = Vec::new();
    let mut errors = Vec::new();
    let target_norm = normalize_match_text(&name);

    for (platform, res) in results {
        match res {
            Ok(list) => {
                let matched = list.into_iter().filter(|t| {
                    t.artists.iter().any(|a| {
                        let an = normalize_match_text(a);
                        !an.is_empty() && (an == target_norm || an.contains(&target_norm))
                    })
                });
                if matches!(platform, StreamingPlatform::Wy | StreamingPlatform::Tx) {
                    primary.extend(matched);
                } else {
                    secondary.extend(matched);
                }
            }
            Err(message) => errors.push(PlatformError { platform, message }),
        }
    }

    primary.extend(secondary);
    let items = merge_tracks(primary, limit);
    if !items.is_empty() {
        errors.clear();
    }
    StreamingTracksResponse { items, errors }
}

pub async fn fetch_related_artists(
    client: &reqwest::Client,
    req: StreamingArtistRequest,
) -> StreamingArtistsResponse {
    let name = req.name.trim().to_string();
    let limit = req.limit.clamp(1, 24) as usize;
    if name.is_empty() {
        return StreamingArtistsResponse {
            items: Vec::new(),
            errors: Vec::new(),
        };
    }
    let targets = resolve_targets(&req.platforms);
    let mut errors = Vec::new();
    let mut collected: Vec<StreamingArtist> = Vec::new();

    let wy_fut = async {
        if targets.contains(&StreamingPlatform::Wy) {
            Some(providers::netease::fetch_similar_artists(client, &name, limit).await)
        } else {
            None
        }
    };
    let tx_fut = async {
        if targets.contains(&StreamingPlatform::Tx) {
            Some(providers::qq::fetch_similar_artists(client, &name, limit).await)
        } else {
            None
        }
    };
    let lfm_fut = async {
        match req
            .lastfm_api_key
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            Some(key) => {
                Some(providers::external::lastfm_similar_artists(client, key, &name, limit).await)
            }
            None => None,
        }
    };

    let (wy_res, tx_res, lfm_res) = tokio::join!(wy_fut, tx_fut, lfm_fut);
    for (platform, maybe) in [
        (StreamingPlatform::Wy, wy_res),
        (StreamingPlatform::Tx, tx_res),
        (StreamingPlatform::Wy, lfm_res),
    ] {
        if let Some(res) = maybe {
            match res {
                Ok(list) => collected.extend(list),
                Err(message) => errors.push(PlatformError { platform, message }),
            }
        }
    }

    let seed_key = artist_dedupe_key(&name);
    let mut seen = HashSet::new();
    if !seed_key.is_empty() {
        seen.insert(seed_key);
    }
    let mut items = Vec::new();
    for artist in collected {
        let key = artist_dedupe_key(&artist.name);
        if key.is_empty() || !seen.insert(key) {
            continue;
        }
        items.push(artist);
        if items.len() >= limit {
            break;
        }
    }
    if !items.is_empty() {
        errors.clear();
    }
    StreamingArtistsResponse { items, errors }
}

fn album_richness(a: &StreamingAlbum) -> usize {
    usize::from(a.cover_url.is_some()) * 2
        + usize::from(a.year.is_some())
        + usize::from(a.song_count.is_some())
        + usize::from(a.description.is_some())
        + usize::from(!a.genres.is_empty())
        + usize::from(!a.artists.is_empty())
}

fn merge_albums(items: Vec<StreamingAlbum>, limit: usize) -> Vec<StreamingAlbum> {
    let mut best: Vec<StreamingAlbum> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for album in items {
        let key = normalize_match_text(&album.name);
        if key.is_empty() {
            continue;
        }
        if let Some(&pos) = index.get(&key) {
            if album_richness(&album) > album_richness(&best[pos]) {
                best[pos] = album;
            }
        } else {
            index.insert(key, best.len());
            best.push(album);
        }
    }
    best.into_iter().take(limit).collect()
}

pub async fn fetch_artist_albums(
    client: &reqwest::Client,
    req: StreamingArtistAlbumsRequest,
) -> StreamingAlbumsResponse {
    let name = req.name.trim().to_string();
    let limit = req.limit.clamp(1, 50) as usize;
    if name.is_empty() {
        return StreamingAlbumsResponse {
            items: Vec::new(),
            errors: Vec::new(),
        };
    }
    if req.platform == Some(StreamingPlatform::Bili)
        || req
            .platforms
            .as_ref()
            .is_some_and(|p| p == &[StreamingPlatform::Bili])
    {
        return StreamingAlbumsResponse {
            items: Vec::new(),
            errors: Vec::new(),
        };
    }
    let targets = resolve_targets(&req.platforms);
    let mut collected = Vec::new();
    let mut errors = Vec::new();
    let wy_id = (req.platform == Some(StreamingPlatform::Wy))
        .then_some(req.artist_id.as_deref())
        .flatten();
    let tx_id = (req.platform == Some(StreamingPlatform::Tx))
        .then_some(req.artist_id.as_deref())
        .flatten();

    let kg_id = (req.platform == Some(StreamingPlatform::Kg))
        .then_some(req.artist_id.as_deref())
        .flatten();

    let wy_fut = async {
        if req.platform == Some(StreamingPlatform::Wy) || targets.contains(&StreamingPlatform::Wy) {
            Some(providers::netease::fetch_artist_albums(client, wy_id, &name, limit).await)
        } else {
            None
        }
    };
    let tx_fut = async {
        if req.platform == Some(StreamingPlatform::Tx) || targets.contains(&StreamingPlatform::Tx) {
            Some(providers::qq::fetch_artist_albums(client, tx_id, &name, limit).await)
        } else {
            None
        }
    };
    let kg_fut = async {
        if req.platform == Some(StreamingPlatform::Kg) || targets.contains(&StreamingPlatform::Kg) {
            Some(providers::kugou::fetch_artist_albums(client, kg_id, &name, limit).await)
        } else {
            None
        }
    };
    let (wy_res, tx_res, kg_res) = tokio::join!(wy_fut, tx_fut, kg_fut);
    for (platform, maybe) in [
        (StreamingPlatform::Wy, wy_res),
        (StreamingPlatform::Tx, tx_res),
        (StreamingPlatform::Kg, kg_res),
    ] {
        if let Some(res) = maybe {
            match res {
                Ok(list) => collected.extend(list),
                Err(message) => errors.push(PlatformError { platform, message }),
            }
        }
    }
    let items = merge_albums(collected, limit);
    if !items.is_empty() {
        errors.clear();
    }
    StreamingAlbumsResponse { items, errors }
}

pub async fn fetch_artist_detail(
    client: &reqwest::Client,
    req: StreamingArtistDetailRequest,
    bili_cookie: Option<&str>,
) -> StreamingArtistDetailResponse {
    let name = req.name.trim().to_string();
    let limit = req.limit.clamp(1, 50) as usize;
    let fallback_platform = req.platform.unwrap_or(StreamingPlatform::Wy);
    let fallback_id = req
        .artist_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("name:{name}"));
    if name.is_empty() {
        return StreamingArtistDetailResponse {
            artist: StreamingArtist {
                platform: fallback_platform,
                id: fallback_id,
                name,
                image_url: None,
                web_url: None,
                source: None,
            },
            description: None,
            genres: Vec::new(),
            album_count: None,
            song_count: None,
            platform_album_count: None,
            platform_song_count: None,
            albums: Vec::new(),
            top_songs: Vec::new(),
            related_artists: Vec::new(),
            platform_ids: HashMap::new(),
            errors: Vec::new(),
        };
    }

    if req.platform == Some(StreamingPlatform::Bili) {
        let up_detail = if let Some(mid) = req
            .artist_id
            .as_deref()
            .filter(|s| s.chars().all(|c| c.is_ascii_digit()))
        {
            providers::bilibili::fetch_up_detail(client, mid, bili_cookie)
                .await
                .ok()
                .flatten()
        } else {
            None
        };
        let top_songs =
            providers::bilibili::search_videos(client, &name, 1, limit as u32, true, bili_cookie)
                .await
                .map(|(tracks, _)| tracks)
                .unwrap_or_default();
        let (artist, description, platform_song_count) = match up_detail {
            Some((a, bio, count)) => (a, bio, count),
            None => (
                StreamingArtist {
                    platform: StreamingPlatform::Bili,
                    id: fallback_id,
                    name,
                    image_url: None,
                    web_url: None,
                    source: None,
                },
                None,
                None,
            ),
        };
        return StreamingArtistDetailResponse {
            artist,
            description,
            genres: Vec::new(),
            album_count: Some(0),
            song_count: Some(top_songs.len() as u32),
            platform_album_count: Some(0),
            platform_song_count,
            albums: Vec::new(),
            top_songs,
            related_artists: Vec::new(),
            platform_ids: HashMap::new(),
            errors: Vec::new(),
        };
    }

    let targets = resolve_targets(&req.platforms);
    let wy_id = (req.platform == Some(StreamingPlatform::Wy))
        .then_some(req.artist_id.as_deref())
        .flatten();
    let tx_id = (req.platform == Some(StreamingPlatform::Tx))
        .then_some(req.artist_id.as_deref())
        .flatten();
    let kg_id = (req.platform == Some(StreamingPlatform::Kg))
        .then_some(req.artist_id.as_deref())
        .flatten();
    let kw_id = (req.platform == Some(StreamingPlatform::Kw))
        .then_some(req.artist_id.as_deref())
        .flatten();
    let mg_id = (req.platform == Some(StreamingPlatform::Mg))
        .then_some(req.artist_id.as_deref())
        .flatten();

    let (wy_res, tx_res, kg_res, kw_res, mg_res, albums_res, top_res, rel_res, mb_res, lfm_res) = tokio::join!(
        providers::netease::fetch_artist_detail(client, wy_id, &name, limit),
        providers::qq::fetch_artist_detail(client, tx_id, &name, limit),
        async {
            if req.platform == Some(StreamingPlatform::Kg)
                || targets.contains(&StreamingPlatform::Kg)
            {
                providers::kugou::fetch_artist_detail(client, kg_id, &name, limit).await
            } else {
                Ok(None)
            }
        },
        async {
            if req.platform == Some(StreamingPlatform::Kw)
                || targets.contains(&StreamingPlatform::Kw)
            {
                providers::kuwo::fetch_artist_detail(client, kw_id, &name, limit).await
            } else {
                Ok(None)
            }
        },
        async {
            if req.platform == Some(StreamingPlatform::Mg)
                || targets.contains(&StreamingPlatform::Mg)
            {
                providers::migu::fetch_artist_detail(client, mg_id, &name, limit).await
            } else {
                Ok(None)
            }
        },
        fetch_artist_albums(
            client,
            StreamingArtistAlbumsRequest {
                platform: req.platform,
                artist_id: req.artist_id.clone(),
                name: name.clone(),
                platforms: Some(targets.clone()),
                limit: limit as u32,
            }
        ),
        fetch_artist_top_songs(
            client,
            StreamingArtistRequest {
                name: name.clone(),
                platforms: Some(targets.clone()),
                limit: limit as u32,
                lastfm_api_key: req.lastfm_api_key.clone(),
            }
        ),
        fetch_related_artists(
            client,
            StreamingArtistRequest {
                name: name.clone(),
                platforms: Some(targets.clone()),
                limit: 12,
                lastfm_api_key: req.lastfm_api_key.clone(),
            }
        ),
        providers::external::musicbrainz_enrich_artist(client, &name),
        async {
            match req
                .lastfm_api_key
                .as_deref()
                .filter(|s| !s.trim().is_empty())
            {
                Some(key) => {
                    providers::external::lastfm_enrich(client, key, "artist", &name, None).await
                }
                None => None,
            }
        }
    );

    let mut artist = StreamingArtist {
        platform: fallback_platform,
        id: fallback_id,
        name: name.clone(),
        image_url: None,
        web_url: None,
        source: None,
    };
    let mut description: Option<String> = None;
    let mut album_count: Option<u32> = None;
    let mut song_count: Option<u32> = None;
    let mut platform_ids: HashMap<String, String> = HashMap::new();
    let mut errors: Vec<PlatformError> = Vec::new();
    let mut hot_songs: Vec<StreamingTrack> = Vec::new();

    let prefer_tx = req.platform == Some(StreamingPlatform::Tx);
    if prefer_tx {
        if let Ok(Some(tx)) = tx_res {
            platform_ids.insert("tx".into(), tx.artist.id.clone());
            artist = tx.artist;
            description = tx.description;
            album_count = tx.album_count;
            song_count = tx.song_count;
            hot_songs.extend(tx.hot_songs);
        } else if let Err(message) = tx_res {
            errors.push(PlatformError {
                platform: StreamingPlatform::Tx,
                message,
            });
        }
        if let Ok(Some(wy)) = wy_res {
            platform_ids.insert("wy".into(), wy.artist.id.clone());
            if artist.image_url.is_none() {
                artist.image_url = wy.artist.image_url;
            }
            if description.is_none() {
                description = wy.description;
            }
            if album_count.is_none() {
                album_count = wy.album_count;
            }
            if song_count.is_none() {
                song_count = wy.song_count;
            }
            hot_songs.extend(wy.hot_songs);
        } else if let Err(message) = wy_res {
            errors.push(PlatformError {
                platform: StreamingPlatform::Wy,
                message,
            });
        }
    } else {
        if let Ok(Some(wy)) = wy_res {
            platform_ids.insert("wy".into(), wy.artist.id.clone());
            if req.platform.is_none() || req.platform == Some(StreamingPlatform::Wy) {
                artist = wy.artist;
            } else if artist.image_url.is_none() {
                artist.image_url = wy.artist.image_url;
            }
            description = wy.description;
            album_count = wy.album_count;
            song_count = wy.song_count;
            hot_songs.extend(wy.hot_songs);
        } else if let Err(message) = wy_res {
            errors.push(PlatformError {
                platform: StreamingPlatform::Wy,
                message,
            });
        }

        if let Ok(Some(tx)) = tx_res {
            platform_ids.insert("tx".into(), tx.artist.id.clone());
            if artist.image_url.is_none() {
                artist.image_url = tx.artist.image_url;
            }
            if description.is_none() {
                description = tx.description;
            }
            if album_count.is_none() {
                album_count = tx.album_count;
            }
            if song_count.is_none() {
                song_count = tx.song_count;
            }
            hot_songs.extend(tx.hot_songs);
        } else if let Err(message) = tx_res {
            errors.push(PlatformError {
                platform: StreamingPlatform::Tx,
                message,
            });
        }
    }

    let mut extra_genres: Vec<String> = Vec::new();
    for (code, res) in [("kg", kg_res), ("kw", kw_res), ("mg", mg_res)] {
        if let Ok(Some(extra)) = res {
            if let Some(a) = extra.artist {
                if !a.id.starts_with("name:") {
                    platform_ids.entry(code.into()).or_insert(a.id);
                }
                if artist.image_url.is_none() {
                    artist.image_url = a.image_url;
                }
            }
            if description.is_none() {
                description = extra.description;
            }
            if album_count.is_none() {
                album_count = extra.album_count;
            }
            if song_count.is_none() {
                song_count = extra.song_count;
            }
            extra_genres.extend(extra.genres);
            hot_songs.extend(extra.hot_songs);
        }
    }

    hot_songs.extend(top_res.items);
    for track in &mut hot_songs {
        normalize_track_artists(track);
    }
    let top_songs = merge_tracks(hot_songs, limit);
    let mut genres: Vec<String> = Vec::new();
    for raw in mb_res
        .as_ref()
        .map(|m| m.genres.iter())
        .into_iter()
        .flatten()
        .chain(
            lfm_res
                .as_ref()
                .map(|m| m.genres.iter())
                .into_iter()
                .flatten(),
        )
        .chain(extra_genres.iter())
    {
        let Some(norm) = normalize_genre(raw) else {
            continue;
        };
        if !genres.iter().any(|g| g.eq_ignore_ascii_case(&norm)) {
            genres.push(norm);
        }
    }
    if description.is_none() {
        description = lfm_res
            .and_then(|m| m.description)
            .or_else(|| mb_res.and_then(|m| m.description));
    }
    let platform_album_count = album_count;
    let platform_song_count = song_count;
    let loaded_album_count = Some(albums_res.items.len() as u32);
    let loaded_song_count = Some(top_songs.len() as u32);
    if artist.image_url.is_some()
        || !albums_res.items.is_empty()
        || !top_songs.is_empty()
        || description.is_some()
    {
        errors.clear();
    }
    StreamingArtistDetailResponse {
        artist,
        description,
        genres,
        album_count: loaded_album_count,
        song_count: loaded_song_count,
        platform_album_count,
        platform_song_count,
        albums: albums_res.items,
        top_songs,
        related_artists: rel_res.items,
        platform_ids,
        errors,
    }
}

pub async fn fetch_album_detail(
    client: &reqwest::Client,
    req: StreamingAlbumDetailRequest,
    bili_cookie: Option<&str>,
) -> StreamingAlbumDetailResponse {
    let id = req.album_id.trim().to_string();
    let name_hint = req
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !providers::is_bare_numeric_id(s));
    let artist_hint = req
        .artist
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if req.platform == StreamingPlatform::Bili {
        let mut songs = Vec::new();
        if id.starts_with("BV") {
            if let Ok(pages) = providers::bilibili::fetch_pages(client, &id).await {
                for p in pages {
                    songs.push(StreamingTrack {
                        platform: StreamingPlatform::Bili,
                        id: format!("{id}:{}", p.cid),
                        title: p.part.clone(),
                        clean_title: p.part,
                        aliases: Vec::new(),
                        artists: artist_hint.map(|a| vec![a.to_string()]).unwrap_or_default(),
                        artist_ids: Vec::new(),
                        album: name_hint.map(String::from),
                        album_id: Some(id.clone()),
                        duration_ms: (p.duration_secs > 0).then_some(p.duration_secs * 1000),
                        cover_url: None,
                        year: None,
                        release_date: None,
                        track_number: Some(p.page),
                        genres: Vec::new(),
                        description: None,
                        qualities: Vec::new(),
                        page_count: None,
                        web_url: Some(format!("https://www.bilibili.com/video/{id}")),
                        extra: serde_json::json!({ "bvid": id, "cid": p.cid }),
                        score: None,
                    });
                }
            }
        } else if let Some(q) = name_hint.or(artist_hint) {
            if let Ok((tracks, _)) =
                providers::bilibili::search_videos(client, q, 1, 20, true, bili_cookie).await
            {
                songs = tracks;
            }
        }
        return StreamingAlbumDetailResponse {
            album: StreamingAlbum {
                platform: StreamingPlatform::Bili,
                id,
                name: name_hint.unwrap_or("Bilibili").to_string(),
                artists: artist_hint.map(|a| vec![a.to_string()]).unwrap_or_default(),
                artist_ids: Vec::new(),
                cover_url: songs.iter().find_map(|s| s.cover_url.clone()),
                year: None,
                release_date: None,
                song_count: Some(songs.len() as u32),
                duration_ms: None,
                release_type: Some("album".into()),
                record_label: None,
                description: None,
                genres: Vec::new(),
                web_url: None,
            },
            songs,
            errors: Vec::new(),
        };
    }

    let mut errors = Vec::new();
    let res = match req.platform {
        StreamingPlatform::Wy => providers::netease::fetch_album_detail_by_id(client, &id).await,
        StreamingPlatform::Tx => providers::qq::fetch_album_detail_by_mid(client, &id).await,
        StreamingPlatform::Kg => {
            providers::kugou::fetch_album_detail_by_id(client, &id, name_hint, artist_hint).await
        }
        StreamingPlatform::Kw => {
            providers::kuwo::fetch_album_detail_by_id(client, &id, name_hint, artist_hint).await
        }
        StreamingPlatform::Mg => {
            providers::migu::fetch_album_detail_by_id(client, &id, name_hint, artist_hint).await
        }
        StreamingPlatform::Bili => Ok(None),
    };

    let (mut album, mut songs) = match res {
        Ok(Some((a, s))) => (a, s),
        Ok(None) => (
            StreamingAlbum {
                platform: req.platform,
                id: id.clone(),
                name: name_hint.unwrap_or_default().to_string(),
                artists: artist_hint.map(|a| vec![a.to_string()]).unwrap_or_default(),
                artist_ids: Vec::new(),
                cover_url: None,
                year: None,
                release_date: None,
                song_count: None,
                duration_ms: None,
                release_type: Some("album".into()),
                record_label: None,
                description: None,
                genres: Vec::new(),
                web_url: None,
            },
            Vec::new(),
        ),
        Err(message) => {
            errors.push(PlatformError {
                platform: req.platform,
                message,
            });
            (
                StreamingAlbum {
                    platform: req.platform,
                    id: id.clone(),
                    name: name_hint.unwrap_or_default().to_string(),
                    artists: artist_hint.map(|a| vec![a.to_string()]).unwrap_or_default(),
                    artist_ids: Vec::new(),
                    cover_url: None,
                    year: None,
                    release_date: None,
                    song_count: None,
                    duration_ms: None,
                    release_type: Some("album".into()),
                    record_label: None,
                    description: None,
                    genres: Vec::new(),
                    web_url: None,
                },
                Vec::new(),
            )
        }
    };
    if (songs.is_empty() || album.name.is_empty()) && name_hint.is_some() {
        let query_name = name_hint.unwrap_or_default();
        let first_artist =
            artist_hint.and_then(|a| providers::split_artist_names(a).into_iter().next());
        let fallback_artist = first_artist.as_deref();
        let fallback_wy = if req.platform != StreamingPlatform::Wy {
            providers::netease::enrich_album(client, query_name, fallback_artist, &[], false).await
        } else {
            None
        };
        let fallback_id = fallback_wy
            .as_ref()
            .and_then(|m| m.platform_ids.get("wy").cloned());
        if let Some(wy_aid) = fallback_id {
            if let Ok(Some((fa, fs))) =
                providers::netease::fetch_album_detail_by_id(client, &wy_aid).await
            {
                if !fs.is_empty() {
                    album = fa;
                    songs = fs;
                }
            }
        }
        if songs.is_empty() && req.platform != StreamingPlatform::Tx {
            if let Some(tx_meta) =
                providers::qq::enrich_album(client, query_name, fallback_artist, &[], false).await
            {
                if let Some(tx_mid) = tx_meta.platform_ids.get("tx") {
                    if let Ok(Some((fa, fs))) =
                        providers::qq::fetch_album_detail_by_mid(client, tx_mid).await
                    {
                        if !fs.is_empty() {
                            album = fa;
                            songs = fs;
                        }
                    }
                }
            }
        }
    }
    for track in &mut songs {
        normalize_track_artists(track);
    }
    repair_sparse_tracks(client, &mut songs).await;
    if !songs.is_empty() || !album.name.is_empty() {
        errors.clear();
    }
    StreamingAlbumDetailResponse {
        album,
        songs,
        errors,
    }
}

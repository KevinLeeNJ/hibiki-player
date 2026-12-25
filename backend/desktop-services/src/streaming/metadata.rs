use super::clean::normalize_match_text;
use super::genres::{aggregate_genres, normalize_genre, split_genre_string};
use super::model::{
    EnrichedMetadata, MetadataCachedGenresRequest, MetadataCachedGenresResponse,
    MetadataEnrichRequest, SongAnchorHint,
};
use super::providers;
use super::song_match::core_song_title;
use crate::recommendation::{
    build_track_classification, canonicalize_genre_id, refine_pop_with_language,
    resolve_api_language,
};
use music_local_store::{
    MetadataCacheEntry, Store, CLASSIFICATION_SOURCE_ONLINE, CLASSIFICATION_SOURCE_TAG,
};
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{broadcast, Semaphore};
use tokio::time::Instant;

const HIT_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS: i64 = 24 * 60 * 60 * 1000;
const MAX_STALE_MS: i64 = 180 * 24 * 60 * 60 * 1000;
const DEFAULT_METADATA_CACHE_MAX_BYTES: i64 = 512 * 1024 * 1024 / 10;
const MIN_METADATA_CACHE_BYTES: i64 = 8 * 1024 * 1024;
const MAX_METADATA_CACHE_BYTES: i64 = 128 * 1024 * 1024;
pub(crate) const ENRICH_TOTAL_TIMEOUT: Duration = Duration::from_secs(6);
pub(crate) const ENRICH_PER_PLATFORM_TIMEOUT: Duration = Duration::from_millis(3200);
pub(crate) const PRUNE_EVERY_N_WRITES: u64 = 32;

static CACHE_WRITE_COUNT: AtomicU64 = AtomicU64::new(0);

pub(crate) fn remaining_budget(deadline: Instant, now: Instant) -> Duration {
    deadline.saturating_duration_since(now)
}

pub(crate) async fn run_with_platform_timeout<T, F>(
    remaining: Duration,
    per_platform_timeout: Duration,
    fut: F,
) -> Option<T>
where
    F: Future<Output = Option<T>>,
{
    let budget = remaining.min(per_platform_timeout);
    if budget.is_zero() {
        return None;
    }
    tokio::time::timeout(budget, fut).await.ok().flatten()
}

pub(crate) fn should_prune_on_write(write_index: u64, every_n: u64) -> bool {
    every_n > 0 && write_index.is_multiple_of(every_n)
}

const PLATFORM_PRIORITY: &[&str] = &["wy", "tx", "kg", "kw", "mg", "musicbrainz", "lastfm"];

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn build_cache_key(req: &MetadataEnrichRequest) -> String {
    let mut plats: Vec<String> = req
        .enabled_platforms
        .iter()
        .map(|p| p.trim().to_ascii_lowercase())
        .collect();
    plats.sort();
    plats.dedup();
    let entity = req.entity_type.trim().to_ascii_lowercase();
    let plats_str = plats.join(",");
    match entity.as_str() {
        "song" => {
            let core = core_song_title(&req.name);
            let anchor = match req.duration_ms.filter(|&d| d > 0) {
                Some(ms) => format!("d{}", (ms + 500) / 1000),
                None => format!(
                    "a{}",
                    normalize_match_text(req.artist.as_deref().unwrap_or(""))
                ),
            };
            format!("meta:v4:song:{core}:{anchor}:{plats_str}")
        }
        "album" => {
            let album_key = normalize_match_text(&req.name);
            let anchor = match req.sample_songs.first() {
                Some(s) => {
                    let dur_part = s
                        .duration_ms
                        .filter(|&d| d > 0)
                        .map(|ms| format!("d{}", (ms + 500) / 1000))
                        .unwrap_or_default();
                    format!("s:{}:{dur_part}", core_song_title(&s.title))
                }
                None => format!(
                    "a{}",
                    normalize_match_text(req.artist.as_deref().unwrap_or(""))
                ),
            };
            format!("meta:v4:album:{album_key}:{anchor}:{plats_str}")
        }
        _ => format!(
            "meta:v4:{entity}:{}:{plats_str}",
            normalize_match_text(&req.name)
        ),
    }
}

pub fn order_enabled_platforms(raw: &[String]) -> Vec<String> {
    let set: HashSet<String> = raw
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    PLATFORM_PRIORITY
        .iter()
        .filter(|&&code| set.contains(code))
        .map(|&code| code.to_string())
        .collect()
}

pub fn merge_enriched(target: &mut EnrichedMetadata, incoming: EnrichedMetadata, source: &str) {
    let mut contributed = false;
    macro_rules! take_opt {
        ($field:ident, $name:expr) => {
            if target.$field.is_none() {
                if let Some(val) = incoming.$field {
                    target.$field = Some(val);
                    target.field_sources.insert($name.into(), source.into());
                    contributed = true;
                }
            }
        };
    }
    take_opt!(image_url, "imageUrl");
    take_opt!(year, "year");
    take_opt!(release_date, "releaseDate");
    take_opt!(track_count, "trackCount");
    take_opt!(track_number, "trackNumber");
    take_opt!(disc_number, "discNumber");
    take_opt!(description, "description");
    take_opt!(record_label, "recordLabel");
    take_opt!(language, "language");
    take_opt!(mbz_id, "mbzId");
    take_opt!(album_name, "albumName");
    if target.artists.is_empty() && !incoming.artists.is_empty() {
        target.artists = incoming.artists;
        target.field_sources.insert("artists".into(), source.into());
        contributed = true;
    }
    if target.genres.is_empty() && !incoming.genres.is_empty() {
        target.genres = incoming.genres;
        target.field_sources.insert("genres".into(), source.into());
        contributed = true;
    }
    let mut added_tracks = false;
    for (title_key, num) in incoming.track_numbers {
        if let std::collections::hash_map::Entry::Vacant(e) = target.track_numbers.entry(title_key)
        {
            e.insert(num);
            added_tracks = true;
        }
    }
    if added_tracks {
        target
            .field_sources
            .entry("trackNumbers".into())
            .or_insert_with(|| source.into());
        contributed = true;
    }
    for (k, v) in incoming.platform_ids {
        target.platform_ids.entry(k).or_insert(v);
    }
    if contributed && target.source_platform.is_none() {
        target.source_platform = Some(source.to_string());
    }
}

fn all_missing_filled(meta: &EnrichedMetadata, missing: &[String]) -> bool {
    if missing.is_empty() {
        return meta.image_url.is_some()
            && meta.description.is_some()
            && meta.year.is_some()
            && meta.track_count.is_some();
    }
    missing.iter().all(|field| match field.as_str() {
        "imageUrl" => meta.image_url.is_some(),
        "year" => meta.year.is_some(),
        "releaseDate" => meta.release_date.is_some(),
        "trackCount" => meta.track_count.is_some(),
        "trackNumber" => meta.track_number.is_some(),
        "discNumber" => meta.disc_number.is_some(),
        "description" => meta.description.is_some(),
        "genres" => !meta.genres.is_empty(),
        "recordLabel" => meta.record_label.is_some(),
        "mbzId" => meta.mbz_id.is_some(),
        _ => true,
    })
}

pub(crate) fn is_image_only_request(missing_fields: &[String]) -> bool {
    !missing_fields.is_empty() && missing_fields.iter().all(|f| f == "imageUrl")
}

fn want_field(missing: &[String], field: &str) -> bool {
    missing.is_empty() || missing.iter().any(|f| f == field)
}

pub(crate) fn platform_can_contribute(
    entity: &str,
    platform: &str,
    merged: &EnrichedMetadata,
    missing: &[String],
) -> bool {
    if entity != "artist" {
        return true;
    }
    match platform {
        "tx" | "kw" | "mg" | "kg" | "wy" => {
            (merged.image_url.is_none() && want_field(missing, "imageUrl"))
                || (merged.description.is_none() && want_field(missing, "description"))
        }
        "lastfm" => {
            (merged.image_url.is_none() && want_field(missing, "imageUrl"))
                || (merged.description.is_none() && want_field(missing, "description"))
                || (merged.genres.is_empty() && want_field(missing, "genres"))
        }
        "musicbrainz" => {
            (merged.mbz_id.is_none() && want_field(missing, "mbzId"))
                || (merged.genres.is_empty() && want_field(missing, "genres"))
                || (merged.description.is_none() && want_field(missing, "description"))
        }
        _ => true,
    }
}

pub(crate) fn has_any_field(meta: &EnrichedMetadata) -> bool {
    meta.image_url.is_some()
        || meta.year.is_some()
        || meta.release_date.is_some()
        || meta.track_count.is_some()
        || meta.track_number.is_some()
        || meta.disc_number.is_some()
        || meta.description.is_some()
        || !meta.genres.is_empty()
        || meta.record_label.is_some()
        || meta.mbz_id.is_some()
        || !meta.artists.is_empty()
        || meta.album_name.is_some()
        || !meta.track_numbers.is_empty()
}

pub fn metadata_budget_from_cover_bytes(cover_max_bytes: usize) -> i64 {
    ((cover_max_bytes as i64) / 10).clamp(MIN_METADATA_CACHE_BYTES, MAX_METADATA_CACHE_BYTES)
}

#[derive(Default)]
pub struct EnrichmentCoordinator {
    in_flight: Arc<Mutex<HashMap<String, broadcast::Sender<EnrichedMetadata>>>>,
}

impl EnrichmentCoordinator {
    #[allow(clippy::too_many_arguments)]
    pub async fn enrich(
        &self,
        client: &reqwest::Client,
        store: &Arc<Mutex<Option<Store>>>,
        gate: &Arc<Semaphore>,
        max_cache_bytes: i64,
        req: MetadataEnrichRequest,
    ) -> EnrichedMetadata {
        let name = req.name.trim().to_string();
        if name.is_empty() {
            return EnrichedMetadata::default();
        }
        let mut ordered = order_enabled_platforms(&req.enabled_platforms);
        let is_song_genres = req.entity_type.eq_ignore_ascii_case("song")
            && want_field(&req.missing_fields, "genres");
        if is_song_genres {
            for extra in ["itunes", "deezer"] {
                if !ordered.iter().any(|p| p == extra) {
                    ordered.insert(0, extra.to_string());
                }
            }
        }
        if ordered.is_empty() {
            return EnrichedMetadata::default();
        }
        let key = build_cache_key(&req);
        let now = now_ms();

        let mut stale_upgrade_base: Option<EnrichedMetadata> = None;
        if !req.force_refresh {
            if let Some((cached, is_stale)) = read_cache_swr_async(store, &key, now).await {
                if is_stale {
                    self.spawn_swr_refresh(
                        client.clone(),
                        store.clone(),
                        gate.clone(),
                        max_cache_bytes,
                        key.clone(),
                        req.clone(),
                        ordered.clone(),
                    );
                    persist_song_classification(store, &req, &cached, now);
                    return cached;
                }
                let can_upgrade_artist = req.entity_type.eq_ignore_ascii_case("artist")
                    && !req.sample_songs.is_empty()
                    && !cached.sample_songs_upgraded
                    && (cached.image_url.is_none() || cached.description.is_none());
                let entity_lc = req.entity_type.trim().to_ascii_lowercase();
                let can_check_genres = entity_lc != "artist"
                    || ordered
                        .iter()
                        .any(|p| matches!(p.as_str(), "musicbrainz" | "lastfm"));
                let needs_genre_check = want_field(&req.missing_fields, "genres")
                    && can_check_genres
                    && cached.genres.is_empty()
                    && !cached.genres_checked;
                if needs_genre_check {
                    let mut merged = cached;
                    let extra = fetch_from_platforms(client, gate, &req, &ordered).await;
                    merge_into_existing(&mut merged, extra, &ordered);
                    merged.genres_checked = true;
                    merged.from_cache = false;
                    write_cache_async(
                        store,
                        &key,
                        &req.entity_type,
                        merged.clone(),
                        now,
                        max_cache_bytes,
                    )
                    .await;
                    return merged;
                }
                if !can_upgrade_artist {
                    let remaining: Vec<String> =
                        unqueried_platforms(&ordered, &cached.queried_platforms)
                            .into_iter()
                            .filter(|p| {
                                platform_can_contribute(&entity_lc, p, &cached, &req.missing_fields)
                            })
                            .collect();
                    if all_missing_filled(&cached, &req.missing_fields) || remaining.is_empty() {
                        persist_song_classification(store, &req, &cached, now);
                        return cached;
                    }
                    let mut merged = cached;
                    let extra = fetch_from_platforms(client, gate, &req, &remaining).await;
                    merge_into_existing(&mut merged, extra, &remaining);
                    if want_field(&req.missing_fields, "genres") {
                        merged.genres_checked = true;
                    }
                    merged.from_cache = false;
                    write_cache_async(
                        store,
                        &key,
                        &req.entity_type,
                        merged.clone(),
                        now,
                        max_cache_bytes,
                    )
                    .await;
                    return merged;
                }
                stale_upgrade_base = Some(cached);
            }
        }

        let (tx, mut rx_opt) = {
            let mut map = self.in_flight.lock();
            if let Some(existing) = map.get(&key) {
                (None, Some(existing.subscribe()))
            } else {
                let (tx, _) = broadcast::channel(4);
                map.insert(key.clone(), tx.clone());
                (Some(tx), None)
            }
        };
        if let Some(ref mut rx) = rx_opt {
            return rx.recv().await.unwrap_or_default();
        }

        let mut result = fetch_from_platforms(client, gate, &req, &ordered).await;
        if let Some(base) = stale_upgrade_base {
            let fallback_source = base.source_platform.clone().unwrap_or_default();
            merge_enriched(&mut result, base, &fallback_source);
            result.sample_songs_upgraded = true;
        }
        let is_genres_only = req.entity_type.eq_ignore_ascii_case("song")
            && req.missing_fields.len() == 1
            && req.missing_fields[0] == "genres";
        if !is_genres_only || !result.genres.is_empty() {
            write_cache_async(
                store,
                &key,
                &req.entity_type,
                result.clone(),
                now,
                max_cache_bytes,
            )
            .await;
        }
        persist_song_classification(store, &req, &result, now);
        if let Some(tx) = tx {
            let _ = tx.send(result.clone());
        }
        self.in_flight.lock().remove(&key);
        result
    }

    #[allow(clippy::too_many_arguments)]
    fn spawn_swr_refresh(
        &self,
        client: reqwest::Client,
        store: Arc<Mutex<Option<Store>>>,
        gate: Arc<Semaphore>,
        max_cache_bytes: i64,
        key: String,
        req: MetadataEnrichRequest,
        ordered: Vec<String>,
    ) {
        let in_flight = self.in_flight.clone();
        let tx = {
            let mut map = in_flight.lock();
            if map.contains_key(&key) {
                return;
            }
            let (tx, _) = broadcast::channel(4);
            map.insert(key.clone(), tx.clone());
            tx
        };
        let entity_type = req.entity_type.clone();
        tokio::spawn(async move {
            let refreshed = fetch_from_platforms(&client, &gate, &req, &ordered).await;
            write_cache_async(
                &store,
                &key,
                &entity_type,
                refreshed.clone(),
                now_ms(),
                max_cache_bytes,
            )
            .await;
            let _ = tx.send(refreshed);
            in_flight.lock().remove(&key);
        });
    }
}

pub fn unqueried_platforms(ordered: &[String], queried: &[String]) -> Vec<String> {
    if queried.is_empty() {
        return ordered.to_vec();
    }
    ordered
        .iter()
        .filter(|p| !queried.iter().any(|q| q == *p))
        .cloned()
        .collect()
}

pub fn merge_into_existing(
    base: &mut EnrichedMetadata,
    extra: EnrichedMetadata,
    newly_queried: &[String],
) {
    let source_map = extra.field_sources.clone();
    let fallback_source = extra
        .source_platform
        .clone()
        .unwrap_or_else(|| "unknown".into());
    merge_enriched(base, extra, &fallback_source);
    for (field, src) in source_map {
        base.field_sources
            .entry(field)
            .and_modify(|existing| {
                if existing == &fallback_source {
                    *existing = src.clone();
                }
            })
            .or_insert(src);
    }
    for p in newly_queried {
        if !base.queried_platforms.iter().any(|q| q == p) {
            base.queried_platforms.push(p.clone());
        }
    }
}

async fn fetch_from_platforms(
    client: &reqwest::Client,
    gate: &Arc<Semaphore>,
    req: &MetadataEnrichRequest,
    ordered: &[String],
) -> EnrichedMetadata {
    let Ok(_permit) = gate.acquire().await else {
        return EnrichedMetadata::default();
    };
    let mut merged = EnrichedMetadata::default();
    let entity = req.entity_type.trim().to_ascii_lowercase();
    let image_only = is_image_only_request(&req.missing_fields);
    let needs_details = !image_only;
    if entity == "artist" && !req.sample_songs.is_empty() {
        merged.sample_songs_upgraded = true;
    }
    let song_hint = SongAnchorHint {
        title: req.name.clone(),
        duration_ms: req.duration_ms,
        artist: req.artist.clone(),
        album: req.album.clone(),
    };
    if entity == "song" && req.missing_fields.len() == 1 && req.missing_fields[0] == "genres" {
        return fetch_song_genres_concurrent(client, req, &song_hint, ordered).await;
    }
    let mut genre_batches: Vec<(String, Vec<String>)> = Vec::new();
    let wants_genres = want_field(&req.missing_fields, "genres");
    let genre_sources_target = ordered
        .iter()
        .filter(|p| {
            matches!(
                p.as_str(),
                "itunes" | "deezer" | "wy" | "tx" | "musicbrainz" | "lastfm"
            )
        })
        .count()
        .min(3);
    let deadline = Instant::now() + ENRICH_TOTAL_TIMEOUT;
    for platform in ordered {
        let remaining = remaining_budget(deadline, Instant::now());
        if remaining.is_zero() {
            break;
        }
        let non_genre_missing: Vec<String> = req
            .missing_fields
            .iter()
            .filter(|f| f.as_str() != "genres")
            .cloned()
            .collect();
        let non_genre_done = !req.missing_fields.is_empty()
            && !non_genre_missing.is_empty()
            && all_missing_filled(&merged, &non_genre_missing);
        let genre_done = !wants_genres || genre_batches.len() >= genre_sources_target;
        if non_genre_done && genre_done {
            break;
        }
        if !wants_genres && all_missing_filled(&merged, &req.missing_fields) {
            break;
        }
        if !platform_can_contribute(&entity, platform, &merged, &req.missing_fields) {
            continue;
        }
        let fetched = run_with_platform_timeout(remaining, ENRICH_PER_PLATFORM_TIMEOUT, async {
            match (entity.as_str(), platform.as_str()) {
                ("artist", "wy") => {
                    providers::netease::enrich_artist(
                        client,
                        &req.name,
                        &req.sample_songs,
                        needs_details,
                    )
                    .await
                }
                ("artist", "tx") => {
                    providers::qq::enrich_artist(client, &req.name, &req.sample_songs).await
                }
                ("artist", "kg") => providers::kugou::enrich_artist(client, &req.name).await,
                ("artist", "kw") => providers::kuwo::enrich_artist(client, &req.name).await,
                ("artist", "mg") => providers::migu::enrich_artist(client, &req.name).await,
                ("artist", "musicbrainz") => {
                    providers::external::musicbrainz_enrich_artist(client, &req.name).await
                }
                ("artist", "lastfm") => {
                    providers::external::lastfm_enrich(
                        client,
                        req.lastfm_api_key.as_deref().unwrap_or(""),
                        "artist",
                        &req.name,
                        None,
                    )
                    .await
                }
                ("album", "wy") => {
                    providers::netease::enrich_album(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                        &req.sample_songs,
                        needs_details,
                    )
                    .await
                }
                ("album", "tx") => {
                    providers::qq::enrich_album(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                        &req.sample_songs,
                        needs_details,
                    )
                    .await
                }
                ("album", "kg") => {
                    providers::kugou::enrich_album(client, &req.name, req.artist.as_deref()).await
                }
                ("album", "kw") => {
                    providers::kuwo::enrich_album(client, &req.name, req.artist.as_deref()).await
                }
                ("album", "mg") => {
                    providers::migu::enrich_album(client, &req.name, req.artist.as_deref()).await
                }
                ("album", "musicbrainz") => {
                    providers::external::musicbrainz_enrich_album(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                    )
                    .await
                }
                ("album", "lastfm") => {
                    providers::external::lastfm_enrich(
                        client,
                        req.lastfm_api_key.as_deref().unwrap_or(""),
                        "album",
                        &req.name,
                        req.artist.as_deref(),
                    )
                    .await
                }
                ("song", "itunes") => {
                    providers::external::itunes_enrich_song(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                        req.duration_ms,
                    )
                    .await
                }
                ("song", "deezer") => {
                    providers::external::deezer_enrich_song(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                        req.duration_ms,
                    )
                    .await
                }
                ("song", "wy") => providers::netease::enrich_song(client, &song_hint).await,
                ("song", "tx") => providers::qq::enrich_song(client, &song_hint).await,
                ("song", "kg") => providers::kugou::enrich_song(client, &song_hint).await,
                ("song", "kw") => providers::kuwo::enrich_song(client, &song_hint).await,
                ("song", "mg") => providers::migu::enrich_song(client, &song_hint).await,
                ("song", "musicbrainz") => {
                    providers::external::musicbrainz_enrich_song(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                    )
                    .await
                }
                ("song", "lastfm") => {
                    providers::external::lastfm_enrich(
                        client,
                        req.lastfm_api_key.as_deref().unwrap_or(""),
                        "song",
                        &req.name,
                        req.artist.as_deref(),
                    )
                    .await
                }
                _ => None,
            }
        })
        .await;
        let skipped_detail_hit = image_only
            && fetched
                .as_ref()
                .is_some_and(|m| m.image_url.is_some() && m.description.is_none())
            && matches!(
                (entity.as_str(), platform.as_str()),
                ("artist", "wy") | ("album", "wy") | ("album", "tx")
            );
        if !skipped_detail_hit && !merged.queried_platforms.iter().any(|q| q == platform) {
            merged.queried_platforms.push(platform.clone());
        }
        if let Some(partial) = fetched {
            if !partial.genres.is_empty() {
                genre_batches.push((platform.clone(), partial.genres.clone()));
            }
            merge_enriched(&mut merged, partial, platform);
        }
    }
    if wants_genres {
        merged.genres_checked = true;
    }
    if !genre_batches.is_empty() {
        let max_genres = if entity == "song" { 1 } else { 5 };
        let aggregated = aggregate_genres(&genre_batches, max_genres);
        if !aggregated.is_empty() {
            merged.genres = aggregated;
            let srcs: Vec<&str> = genre_batches.iter().map(|(s, _)| s.as_str()).collect();
            merged.field_sources.insert("genres".into(), srcs.join("+"));
        }
    }
    merged
}

async fn fetch_song_genres_concurrent(
    client: &reqwest::Client,
    req: &MetadataEnrichRequest,
    song_hint: &SongAnchorHint,
    ordered: &[String],
) -> EnrichedMetadata {
    let has = |code: &str| ordered.iter().any(|p| p == code);
    let timeout = ENRICH_PER_PLATFORM_TIMEOUT;
    let lfm_key = req.lastfm_api_key.as_deref().unwrap_or("");
    let (itunes, deezer, qq, wy, lastfm) = tokio::join!(
        async {
            if has("itunes") {
                run_with_platform_timeout(
                    timeout,
                    timeout,
                    providers::external::itunes_enrich_song(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                        req.duration_ms,
                    ),
                )
                .await
            } else {
                None
            }
        },
        async {
            if has("deezer") {
                run_with_platform_timeout(
                    timeout,
                    timeout,
                    providers::external::deezer_enrich_song(
                        client,
                        &req.name,
                        req.artist.as_deref(),
                        req.duration_ms,
                    ),
                )
                .await
            } else {
                None
            }
        },
        async {
            if has("tx") {
                run_with_platform_timeout(
                    timeout,
                    timeout,
                    providers::qq::enrich_song(client, song_hint),
                )
                .await
            } else {
                None
            }
        },
        async {
            if has("wy") {
                run_with_platform_timeout(
                    timeout,
                    timeout,
                    providers::netease::enrich_song(client, song_hint),
                )
                .await
            } else {
                None
            }
        },
        async {
            if has("lastfm") && !lfm_key.trim().is_empty() {
                run_with_platform_timeout(
                    timeout,
                    timeout,
                    providers::external::lastfm_enrich(
                        client,
                        lfm_key,
                        "song",
                        &req.name,
                        req.artist.as_deref(),
                    ),
                )
                .await
            } else {
                None
            }
        },
    );

    let mut merged = EnrichedMetadata {
        genres_checked: true,
        queried_platforms: ordered.to_vec(),
        ..Default::default()
    };
    let mut batches: Vec<(String, Vec<String>)> = Vec::new();
    for (src, opt) in [
        ("itunes", itunes),
        ("deezer", deezer),
        ("tx", qq),
        ("wy", wy),
        ("lastfm", lastfm),
    ] {
        if let Some(m) = opt {
            if !m.genres.is_empty() {
                batches.push((src.to_string(), m.genres.clone()));
            }
            merge_enriched(&mut merged, m, src);
        }
    }
    if !batches.is_empty() {
        let agg = aggregate_genres(&batches, 1);
        if !agg.is_empty() {
            merged.genres = agg;
            let srcs: Vec<&str> = batches.iter().map(|(s, _)| s.as_str()).collect();
            merged.field_sources.insert("genres".into(), srcs.join("+"));
        }
    }
    merged
}

fn persist_song_classification(
    store: &Arc<Mutex<Option<Store>>>,
    req: &MetadataEnrichRequest,
    meta: &EnrichedMetadata,
    now: i64,
) {
    if !req.entity_type.eq_ignore_ascii_case("song") {
        return;
    }
    let (Some(lib_id), Some(track_id)) = (
        req.library_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
        req.track_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    ) else {
        return;
    };
    let online_genre = meta
        .genres
        .first()
        .and_then(|g| canonicalize_genre_id(g))
        .map(String::from);
    let (primary, score, source) = if let Some(g) = online_genre {
        (g, 0.9, CLASSIFICATION_SOURCE_ONLINE)
    } else if let Some(g) = req
        .embedded_genres
        .iter()
        .flat_map(|raw| split_genre_string(raw))
        .find_map(|part| normalize_genre(&part))
    {
        (g, 0.6, CLASSIFICATION_SOURCE_TAG)
    } else {
        return;
    };
    let cached_lyrics = store
        .lock()
        .as_ref()
        .and_then(|db| db.cached_lyrics_text(lib_id, track_id));
    let lang = resolve_api_language(
        meta.language.as_deref(),
        cached_lyrics.as_deref(),
        Some(&primary),
    );
    let primary = refine_pop_with_language(primary, lang);
    let cls = build_track_classification(
        lib_id,
        track_id,
        "online-genre-v1",
        primary,
        score,
        lang.map(|l| l.language),
        lang.map(|l| l.source),
        source,
        now,
    );
    if let Some(db) = store.lock().as_mut() {
        let _ = db.upsert_track_classification(&cls);
    }
}

pub fn cached_genres_batch(
    store: &Arc<Mutex<Option<Store>>>,
    req: MetadataCachedGenresRequest,
) -> MetadataCachedGenresResponse {
    let now = now_ms();
    let guard = store.lock();
    let Some(db) = guard.as_ref() else {
        return MetadataCachedGenresResponse {
            items: vec![Vec::new(); req.items.len()],
        };
    };
    let items = req
        .items
        .into_iter()
        .map(|item| {
            if item.enabled_platforms.is_empty() || item.name.trim().is_empty() {
                return Vec::new();
            }
            let enrich_req = MetadataEnrichRequest {
                entity_type: "song".into(),
                name: item.name,
                artist: item.artist,
                duration_ms: item.duration_ms,
                enabled_platforms: item.enabled_platforms,
                ..Default::default()
            };
            let key = build_cache_key(&enrich_req);
            let Ok(Some((entry, _))) = db.get_metadata_cache_swr(&key, now, MAX_STALE_MS) else {
                return Vec::new();
            };
            let Ok(parsed) = serde_json::from_str::<EnrichedMetadata>(&entry.payload_json) else {
                return Vec::new();
            };
            let mut out = Vec::new();
            for g in parsed.genres {
                let Some(norm) = normalize_genre(&g) else {
                    continue;
                };
                if !out.iter().any(|x: &String| x.eq_ignore_ascii_case(&norm)) {
                    out.push(norm);
                }
            }
            out
        })
        .collect();
    MetadataCachedGenresResponse { items }
}

fn read_cache_swr(
    store: &Arc<Mutex<Option<Store>>>,
    key: &str,
    now: i64,
) -> Option<(EnrichedMetadata, bool)> {
    let guard = store.lock();
    let db = guard.as_ref()?;
    let (entry, is_stale) = db.get_metadata_cache_swr(key, now, MAX_STALE_MS).ok()??;
    let mut parsed: EnrichedMetadata = serde_json::from_str(&entry.payload_json).ok()?;
    parsed.from_cache = true;
    Some((parsed, is_stale))
}

async fn read_cache_swr_async(
    store: &Arc<Mutex<Option<Store>>>,
    key: &str,
    now: i64,
) -> Option<(EnrichedMetadata, bool)> {
    let store = Arc::clone(store);
    let key = key.to_string();
    tokio::task::spawn_blocking(move || read_cache_swr(&store, &key, now))
        .await
        .ok()
        .flatten()
}

pub(crate) fn write_cache_with_prune(
    store: &Arc<Mutex<Option<Store>>>,
    key: &str,
    entity_type: &str,
    data: &EnrichedMetadata,
    now: i64,
    max_cache_bytes: i64,
    should_prune: bool,
) {
    let Ok(payload_json) = serde_json::to_string(data) else {
        return;
    };
    let hit = has_any_field(data);
    let entry = MetadataCacheEntry {
        cache_key: key.to_string(),
        entity_type: entity_type.to_string(),
        source_platform: data.source_platform.clone(),
        byte_size: (key.len() + payload_json.len()) as i64,
        payload_json,
        status: if hit { "hit".into() } else { "miss".into() },
        fetched_at: now,
        accessed_at: now,
        expires_at: now + if hit { HIT_TTL_MS } else { MISS_TTL_MS },
    };
    let mut guard = store.lock();
    if let Some(db) = guard.as_mut() {
        let _ = db.put_metadata_cache(&entry);
        if should_prune {
            let budget = if max_cache_bytes > 0 {
                max_cache_bytes
            } else {
                DEFAULT_METADATA_CACHE_MAX_BYTES
            };
            let _ = db.prune_metadata_cache(budget, now);
        }
    }
}

pub(crate) fn write_cache(
    store: &Arc<Mutex<Option<Store>>>,
    key: &str,
    entity_type: &str,
    data: &EnrichedMetadata,
    now: i64,
    max_cache_bytes: i64,
) {
    let write_count = CACHE_WRITE_COUNT.fetch_add(1, Ordering::Relaxed) + 1;
    let should_prune = should_prune_on_write(write_count, PRUNE_EVERY_N_WRITES);
    write_cache_with_prune(
        store,
        key,
        entity_type,
        data,
        now,
        max_cache_bytes,
        should_prune,
    );
}

async fn write_cache_async(
    store: &Arc<Mutex<Option<Store>>>,
    key: &str,
    entity_type: &str,
    data: EnrichedMetadata,
    now: i64,
    max_cache_bytes: i64,
) {
    let store = Arc::clone(store);
    let key = key.to_string();
    let entity_type = entity_type.to_string();
    let _ = tokio::task::spawn_blocking(move || {
        write_cache(&store, &key, &entity_type, &data, now, max_cache_bytes);
    })
    .await;
}

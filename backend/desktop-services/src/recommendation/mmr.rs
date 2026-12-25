use crate::recommendation::index::VectorSnapshot;
use crate::recommendation::scoring::{
    candidate_primary_genre, genre_similarity, has_positive_preference,
};
use crate::recommendation::types::{
    CandidateTrack, RecommendAlbumItem, RecommendDebugReason, RecommendProfile,
    RecommendWeightsAndConstraints,
};
use music_local_store::TrackClassification;
use std::collections::{HashMap, HashSet};

const MS_PER_DAY: i64 = 24 * 60 * 60 * 1000;
const HERO_REDISCOVERY_DAYS: i64 = 30;
const HERO_REDISCOVERY_RATIO: f32 = 0.35;
const MMR_POOL_SIZE: usize = 150;

#[derive(Clone)]
pub(crate) struct ScoredCandidate<'a> {
    pub(crate) track: &'a CandidateTrack,
    pub(crate) score: f32,
    pub(crate) reasons: Vec<RecommendDebugReason>,
    pub(crate) rediscovery: f32,
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn mmr_select<'a>(
    scored: &[ScoredCandidate<'a>],
    limit: usize,
    profile: RecommendProfile,
    seed_genres: &[String],
    weights: &RecommendWeightsAndConstraints,
    clap_snap: Option<&VectorSnapshot>,
    classifications: &HashMap<String, TrackClassification>,
) -> Vec<ScoredCandidate<'a>> {
    let pool_len = scored.len().min(MMR_POOL_SIZE);
    let pool = &scored[..pool_len];
    let explore_slots = ((limit as f32) * weights.explore_ratio).round() as usize;
    let main_limit = limit.saturating_sub(explore_slots);

    let max_per_genre = (profile == RecommendProfile::HomeHero)
        .then(|| ((limit as f32) * 0.4).ceil().max(2.0) as usize);

    let mut chosen: Vec<ScoredCandidate<'a>> = Vec::with_capacity(limit);
    let mut used = vec![false; pool_len];
    let mut album_counts: HashMap<&str, usize> = HashMap::new();
    let mut genre_counts: HashMap<String, usize> = HashMap::new();

    for _ in 0..main_limit {
        let pick = pick_next_mmr(
            pool,
            &used,
            &chosen,
            &album_counts,
            &genre_counts,
            max_per_genre,
            weights,
            clap_snap,
            classifications,
            true,
        )
        .or_else(|| {
            pick_next_mmr(
                pool,
                &used,
                &chosen,
                &album_counts,
                &genre_counts,
                None,
                weights,
                clap_snap,
                classifications,
                false,
            )
        });
        let Some(best_idx) = pick else { break };
        used[best_idx] = true;
        *album_counts
            .entry(pool[best_idx].track.album_id.as_str())
            .or_insert(0) += 1;
        if let Some(g) = candidate_primary_genre(
            pool[best_idx].track,
            classifications.get(&pool[best_idx].track.track_id),
        ) {
            *genre_counts.entry(g.to_string()).or_insert(0) += 1;
        }
        chosen.push(pool[best_idx].clone());
    }

    inject_explore_slots(
        pool,
        &mut used,
        &mut chosen,
        &mut album_counts,
        limit,
        explore_slots,
        weights.max_per_album,
        seed_genres,
        classifications,
    );
    chosen
}

#[allow(clippy::too_many_arguments)]
fn inject_explore_slots<'a>(
    pool: &[ScoredCandidate<'a>],
    used: &mut [bool],
    chosen: &mut Vec<ScoredCandidate<'a>>,
    album_counts: &mut HashMap<&'a str, usize>,
    limit: usize,
    explore_slots: usize,
    max_per_album: usize,
    seed_genres: &[String],
    classifications: &HashMap<String, TrackClassification>,
) {
    if explore_slots == 0 || chosen.len() >= limit {
        return;
    }
    let mut explore_order: Vec<usize> = (0..pool.len())
        .filter(|&i| !used[i] && pool[i].score >= 0.25)
        .collect();
    explore_order.sort_by_key(|&i| {
        let track = pool[i].track;
        let matches_taste = candidate_primary_genre(track, classifications.get(&track.track_id))
            .is_some_and(|g| seed_genres.iter().any(|sg| genre_similarity(g, sg) > 0.0));
        (!matches_taste, track.play_count)
    });
    for idx in explore_order {
        if chosen.len() >= limit {
            break;
        }
        let cand = &pool[idx];
        if *album_counts.get(cand.track.album_id.as_str()).unwrap_or(&0) >= max_per_album {
            continue;
        }
        used[idx] = true;
        *album_counts
            .entry(cand.track.album_id.as_str())
            .or_insert(0) += 1;
        chosen.push(cand.clone());
    }
}

#[allow(clippy::too_many_arguments)]
fn pick_next_mmr<'a>(
    pool: &[ScoredCandidate<'a>],
    used: &[bool],
    chosen: &[ScoredCandidate<'a>],
    album_counts: &HashMap<&str, usize>,
    genre_counts: &HashMap<String, usize>,
    max_per_genre: Option<usize>,
    weights: &RecommendWeightsAndConstraints,
    clap_snap: Option<&VectorSnapshot>,
    classifications: &HashMap<String, TrackClassification>,
    enforce_limits: bool,
) -> Option<usize> {
    let lambda = weights.mmr_lambda;
    let cooldown = weights.artist_cooldown;
    let mut best: Option<(usize, f32)> = None;

    for (i, cand) in pool.iter().enumerate() {
        if used[i] {
            continue;
        }
        if enforce_limits
            && violates_limits(
                cand.track,
                chosen,
                album_counts,
                genre_counts,
                max_per_genre,
                weights,
                cooldown,
                classifications,
            )
        {
            continue;
        }
        let max_sim = chosen
            .iter()
            .map(|sel| rep_similarity(cand.track, sel.track, clap_snap, classifications))
            .fold(0.0_f32, f32::max);
        let mmr = lambda * cand.score - (1.0 - lambda) * max_sim;
        if best.is_none_or(|(_, b)| mmr > b) {
            best = Some((i, mmr));
        }
    }
    best.map(|(i, _)| i)
}

#[allow(clippy::too_many_arguments)]
fn violates_limits(
    track: &CandidateTrack,
    chosen: &[ScoredCandidate<'_>],
    album_counts: &HashMap<&str, usize>,
    genre_counts: &HashMap<String, usize>,
    max_per_genre: Option<usize>,
    weights: &RecommendWeightsAndConstraints,
    cooldown: usize,
    classifications: &HashMap<String, TrackClassification>,
) -> bool {
    if *album_counts.get(track.album_id.as_str()).unwrap_or(&0) >= weights.max_per_album {
        return true;
    }
    if let Some(cap) = max_per_genre {
        if let Some(g) = candidate_primary_genre(track, classifications.get(&track.track_id)) {
            if genre_counts.get(g).copied().unwrap_or(0) >= cap {
                return true;
            }
        }
    }
    if cooldown > 0 && !track.artist_id.is_empty() {
        let recent_start = chosen.len().saturating_sub(cooldown);
        if chosen[recent_start..]
            .iter()
            .any(|s| s.track.artist_id == track.artist_id)
        {
            return true;
        }
    }
    false
}

fn rep_similarity(
    a: &CandidateTrack,
    b: &CandidateTrack,
    clap_snap: Option<&VectorSnapshot>,
    classifications: &HashMap<String, TrackClassification>,
) -> f32 {
    if let Some(snap) = clap_snap {
        if let Some(cos) = snap.cosine_between(&a.track_id, &b.track_id) {
            return ((cos + 1.0) * 0.5).clamp(0.0, 1.0);
        }
    }
    let mut sim = 0.0_f32;
    if !a.artist_id.is_empty() && a.artist_id == b.artist_id {
        sim += 0.55;
    }
    if !a.album_id.is_empty() && a.album_id == b.album_id {
        sim += 0.30;
    }
    let ga = candidate_primary_genre(a, classifications.get(&a.track_id));
    let gb = candidate_primary_genre(b, classifications.get(&b.track_id));
    if ga.is_some() && ga == gb {
        sim += 0.25;
    }
    sim.min(1.0)
}

pub(crate) fn aggregate_hero_albums(
    scored: &[ScoredCandidate<'_>],
    all_tracks: &[CandidateTrack],
    limit: usize,
    now_ms: i64,
) -> Vec<RecommendAlbumItem> {
    let mut album_has_cover: HashMap<&str, bool> = HashMap::new();
    for t in all_tracks {
        if t.has_cover {
            album_has_cover.insert(t.album_id.as_str(), true);
        }
    }
    let mut by_album: HashMap<&str, Vec<&ScoredCandidate<'_>>> = HashMap::new();
    for item in scored {
        if album_has_cover
            .get(item.track.album_id.as_str())
            .copied()
            .unwrap_or(false)
        {
            by_album
                .entry(item.track.album_id.as_str())
                .or_default()
                .push(item);
        }
    }

    let cutoff = now_ms.saturating_sub(HERO_REDISCOVERY_DAYS * MS_PER_DAY);
    let mut albums: Vec<(RecommendAlbumItem, bool, String)> = Vec::new();
    for (album_id, mut items) in by_album {
        items.sort_by(|a, b| b.score.total_cmp(&a.score));
        let top1 = items.first().map_or(0.0, |i| i.score);
        let top2 = items.get(1).map_or(top1 * 0.85, |i| i.score);
        let top3 = items.get(2).map_or(top2 * 0.85, |i| i.score);
        let coverage_bonus = ((items.len().min(5) as f32) - 1.0) * 0.015;
        let album_score = (0.6 * top1 + 0.3 * top2 + 0.1 * top3 + coverage_bonus).clamp(0.0, 1.0);
        let is_rediscovery = items.iter().any(|i| {
            let old_play = i
                .track
                .last_played_at
                .or(i.track.stats.recent_played_at)
                .is_some_and(|ts| ts < cutoff);
            (old_play && has_positive_preference(i.track)) || i.rediscovery >= 0.35
        });
        let rep_ids: Vec<String> = items
            .iter()
            .take(3)
            .map(|i| i.track.track_id.clone())
            .collect();
        let mut reasons = items[0].reasons.clone();
        if is_rediscovery && !reasons.contains(&RecommendDebugReason::Rediscovery) {
            reasons.push(RecommendDebugReason::Rediscovery);
        }
        let artist_id = items[0].track.artist_id.clone();
        albums.push((
            RecommendAlbumItem {
                album_id: album_id.to_string(),
                score: album_score,
                representative_track_ids: rep_ids,
                reasons,
            },
            is_rediscovery,
            artist_id,
        ));
    }
    albums.sort_by(|a, b| b.0.score.total_cmp(&a.0.score));
    select_hero_with_quota(albums, limit)
}

fn select_hero_with_quota(
    albums: Vec<(RecommendAlbumItem, bool, String)>,
    limit: usize,
) -> Vec<RecommendAlbumItem> {
    let target_redisc = ((limit as f32) * HERO_REDISCOVERY_RATIO).round() as usize;
    let mut selected: Vec<RecommendAlbumItem> = Vec::with_capacity(limit);
    let mut seen_album: HashSet<String> = HashSet::new();
    let mut seen_artist: HashSet<String> = HashSet::new();

    for (item, is_redisc, artist) in &albums {
        if selected.len() >= target_redisc || selected.len() >= limit {
            break;
        }
        if *is_redisc && (artist.is_empty() || seen_artist.insert(artist.clone())) {
            seen_album.insert(item.album_id.clone());
            selected.push(item.clone());
        }
    }
    for (item, _, artist) in &albums {
        if selected.len() >= limit {
            break;
        }
        if seen_album.contains(&item.album_id) {
            continue;
        }
        if artist.is_empty() || seen_artist.insert(artist.clone()) {
            seen_album.insert(item.album_id.clone());
            selected.push(item.clone());
        }
    }
    for (item, _, _) in albums {
        if selected.len() >= limit {
            break;
        }
        if seen_album.insert(item.album_id.clone()) {
            selected.push(item);
        }
    }
    selected
}

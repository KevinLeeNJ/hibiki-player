use crate::recommendation::genre_data;
use crate::recommendation::genre_taxonomy::{
    canonicalize_genre_id, normalize_genre_tag, parent_for_subgenre,
};
use crate::recommendation::types::{CandidateTrack, DspAudioFeatures, RecommendProfile};
use music_local_store::TrackClassification;
use std::collections::HashSet;

const CROSS_GENRE_AFFINITY_GROUPS: &[&[&str]] = &[
    &["j_pop", "anime", "vocaloid", "city_pop"],
    &["rnb", "funk_soul", "hiphop", "neo_soul", "disco"],
    &["indie", "rock", "folk", "indie_rock", "indie_pop"],
    &["jazz", "blues", "bossa_nova", "latin"],
    &[
        "ambient",
        "instrumental",
        "classical",
        "orchestral",
        "solo_piano",
        "acoustic",
    ],
    &["soundtrack", "orchestral", "classical", "anime", "game_ost"],
];

/// Returns hierarchical + cross-family affinity in `[0.0, 1.0]` between two canonical genres.
pub fn genre_similarity(a: &str, b: &str) -> f32 {
    let a = a.trim().to_ascii_lowercase();
    let b = b.trim().to_ascii_lowercase();
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    if a == b {
        return 1.0;
    }
    let pa = parent_for_subgenre(&a).unwrap_or(&a);
    let pb = parent_for_subgenre(&b).unwrap_or(&b);
    if pa == pb {
        return 0.65;
    }
    if CROSS_GENRE_AFFINITY_GROUPS.iter().any(|grp| {
        (grp.contains(&a.as_str()) || grp.contains(&pa))
            && (grp.contains(&b.as_str()) || grp.contains(&pb))
    }) {
        return 0.35;
    }
    0.0
}

const MS_PER_HOUR: f64 = 3_600_000.0;
const MS_PER_DAY: f64 = 86_400_000.0;
const REDISCOVERY_MIN_SILENCE_DAYS: f64 = 7.0;
const REDISCOVERY_START_DAYS: f64 = 30.0;
const REDISCOVERY_FULL_DAYS: f64 = 120.0;
const SKIP_STREAK_COOLDOWN_MS: i64 = 7 * 24 * 60 * 60 * 1000;

pub fn candidate_primary_genre<'a>(
    track: &'a CandidateTrack,
    classification: Option<&'a TrackClassification>,
) -> Option<&'a str> {
    if let Some(c) = classification {
        return Some(c.primary_genre.as_str());
    }
    track
        .genre
        .as_deref()
        .and_then(normalize_genre_tag)
        .or_else(|| track.genres.iter().find_map(|g| normalize_genre_tag(g)))
}

pub fn matches_genre_filter(
    track: &CandidateTrack,
    classification: Option<&TrackClassification>,
    filter: &HashSet<String>,
) -> bool {
    if filter.is_empty() {
        return true;
    }
    if let Some(c) = classification {
        if filter.contains(&c.primary_genre.to_ascii_lowercase()) {
            return true;
        }
        if c.sub_genres
            .iter()
            .any(|s| filter.contains(&s.id.to_ascii_lowercase()))
        {
            return true;
        }
        return false;
    }
    for raw in track.genre.iter().chain(track.genres.iter()) {
        let lower = raw.trim().to_ascii_lowercase();
        if filter.contains(&lower) {
            return true;
        }
        if let Some(parent) = normalize_genre_tag(raw) {
            if filter.contains(parent) {
                return true;
            }
        }
    }
    false
}

pub fn candidate_language<'a>(
    track: &'a CandidateTrack,
    classification: Option<&'a TrackClassification>,
) -> Option<&'a str> {
    classification
        .and_then(|c| c.language.as_deref())
        .or(track.language.as_deref())
}

pub fn matches_language_filter(
    track: &CandidateTrack,
    classification: Option<&TrackClassification>,
    filter: &HashSet<String>,
) -> bool {
    if filter.is_empty() {
        return true;
    }
    let Some(lang) = candidate_language(track, classification) else {
        return false;
    };
    filter.contains(&lang.to_ascii_lowercase())
}

pub fn expand_genre_filter(genres: &[String]) -> HashSet<String> {
    let taxonomy = genre_data::taxonomy();
    let mut out = HashSet::new();
    for g in genres {
        let lower = g.trim().to_ascii_lowercase();
        if lower.is_empty() {
            continue;
        }
        let canon = canonicalize_genre_id(&lower).unwrap_or(&lower);
        out.insert(canon.to_string());
        if taxonomy.is_parent(canon) {
            for child in taxonomy.children_of(canon) {
                out.insert(child.to_string());
            }
        }
    }
    out
}

pub fn dsp_similarity(a: &DspAudioFeatures, b: &DspAudioFeatures) -> f32 {
    let de = a.energy - b.energy;
    let db = a.brightness - b.brightness;
    let dd = a.dynamic_range - b.dynamic_range;
    let da = a.danceability - b.danceability;
    let dist = (de * de + db * db + dd * dd + da * da).sqrt() / 2.0;
    (1.0 - dist).clamp(0.0, 1.0)
}

pub fn meta_similarity(
    candidate: &CandidateTrack,
    cand_cls: Option<&TrackClassification>,
    seed: &CandidateTrack,
    seed_cls: Option<&TrackClassification>,
) -> f32 {
    let mut score = 0.0_f32;
    let mut weight = 0.0_f32;

    // Genre overlap (hierarchical + cross-family affinity)
    if let (Some(cg), Some(sg)) = (
        candidate_primary_genre(candidate, cand_cls),
        candidate_primary_genre(seed, seed_cls),
    ) {
        weight += 0.50;
        score += 0.50 * genre_similarity(cg, sg);
    }

    // BPM closeness
    if let (Some(cb), Some(sb)) = (candidate.bpm, seed.bpm) {
        if cb > 0 && sb > 0 {
            weight += 0.15;
            let diff = (cb - sb).abs() as f32;
            let bpm_sim = (1.0 - diff / 60.0).clamp(0.0, 1.0);
            score += 0.15 * bpm_sim;
        }
    }

    // Decade / year closeness
    if let (Some(cy), Some(sy)) = (candidate.year, seed.year) {
        weight += 0.12;
        let diff = (cy - sy).abs() as f32;
        let year_sim = (1.0 - diff / 30.0).clamp(0.0, 1.0);
        score += 0.12 * year_sim;
    }

    // Language affinity
    if let (Some(cl), Some(sl)) = (
        candidate_language(candidate, cand_cls),
        candidate_language(seed, seed_cls),
    ) {
        weight += 0.18;
        if cl == sl {
            score += 0.18;
        } else if (cl == "instrumental") != (sl == "instrumental") {
            score += 0.0;
        } else {
            score += 0.05;
        }
    }

    // Weak artist / album bonus
    weight += 0.05;
    if !candidate.artist_id.is_empty() && candidate.artist_id == seed.artist_id {
        score += 0.04;
    }
    if !candidate.album_id.is_empty() && candidate.album_id == seed.album_id {
        score += 0.01;
    }

    if weight <= 0.0 {
        0.5
    } else {
        (score / weight).clamp(0.0, 1.0)
    }
}

/// Computes the average metadata similarity between a candidate and weighted seed tracks.
pub fn avg_meta_similarity(
    candidate: &CandidateTrack,
    cand_cls: Option<&TrackClassification>,
    seeds: &[(&CandidateTrack, Option<&TrackClassification>, f32)],
) -> f32 {
    if seeds.is_empty() {
        return 0.5;
    }
    let mut sum = 0.0_f32;
    let mut w_sum = 0.0_f32;
    for &(seed, seed_cls, w) in seeds {
        if w <= 0.0 {
            continue;
        }
        sum += meta_similarity(candidate, cand_cls, seed, seed_cls) * w;
        w_sum += w;
    }
    if w_sum <= 0.0 {
        0.5
    } else {
        (sum / w_sum).clamp(0.0, 1.0)
    }
}

pub fn has_positive_preference(track: &CandidateTrack) -> bool {
    if track.favorite || track.rating.is_some_and(|r| r >= 4) {
        return true;
    }
    let total_completed = track.stats.complete_count + track.stats.repeat_count;
    let positive_history = track.play_count >= 2 || total_completed >= 2;
    let denom = total_completed + track.stats.skip_early_count + 1;
    let skip_rate = (track.stats.skip_early_count as f32) / (denom as f32);
    positive_history && skip_rate < 0.35
}

pub fn rediscovery_score(track: &CandidateTrack, now_ms: i64) -> f32 {
    if !has_positive_preference(track) {
        return 0.0;
    }
    let last_played = track.last_played_at.or(track.stats.recent_played_at);
    let Some(last) = last_played else {
        // Favorited / rated tracks never played yet get a modest rediscovery boost.
        return if track.favorite || track.rating.is_some_and(|r| r >= 4) {
            0.5
        } else {
            0.0
        };
    };
    let days_since = ((now_ms - last).max(0) as f64) / MS_PER_DAY;
    if days_since < REDISCOVERY_MIN_SILENCE_DAYS {
        return 0.0;
    }
    if days_since < REDISCOVERY_START_DAYS {
        return ((days_since - REDISCOVERY_MIN_SILENCE_DAYS)
            / (REDISCOVERY_START_DAYS - REDISCOVERY_MIN_SILENCE_DAYS)
            * 0.25) as f32;
    }
    let ramp =
        (days_since - REDISCOVERY_START_DAYS) / (REDISCOVERY_FULL_DAYS - REDISCOVERY_START_DAYS);
    (0.25 + 0.75 * ramp.clamp(0.0, 1.0)).clamp(0.0, 1.0) as f32
}

pub fn skip_penalty(track: &CandidateTrack, now_ms: i64) -> f32 {
    let early = track.stats.skip_early_count as f32;
    if early <= 0.0 {
        return 0.0;
    }
    let complete = (track.stats.complete_count + track.stats.repeat_count) as f32;
    let base = (early / (complete + early + 1.0)) * 0.45;
    let streak_cooldown = track.stats.recent_skip_early_streak >= 2
        && track
            .stats
            .last_skip_early_at
            .is_some_and(|ts| now_ms.saturating_sub(ts) <= SKIP_STREAK_COOLDOWN_MS);
    if streak_cooldown {
        (base + 0.40).min(0.85)
    } else {
        base.min(0.55)
    }
}

pub fn recent_penalty(track: &CandidateTrack, now_ms: i64, cooldown_hours: u64) -> f32 {
    if cooldown_hours == 0 {
        return 0.0;
    }
    let Some(last) = track.last_played_at.or(track.stats.recent_played_at) else {
        return 0.0;
    };
    let hours_ago = ((now_ms - last).max(0) as f64) / MS_PER_HOUR;
    let window = cooldown_hours as f64;
    if hours_ago >= window {
        return 0.0;
    }
    ((1.0 - hours_ago / window) * 0.35).clamp(0.0, 0.35) as f32
}

pub fn language_isolation_penalty(
    candidate: &CandidateTrack,
    cand_cls: Option<&TrackClassification>,
    seed_is_instrumental: Option<bool>,
    has_explicit_language_filter: bool,
) -> f32 {
    if has_explicit_language_filter {
        return 0.0;
    }
    let Some(seed_inst) = seed_is_instrumental else {
        return 0.0;
    };
    let Some(cand_lang) = candidate_language(candidate, cand_cls) else {
        return 0.0;
    };
    let cand_inst = cand_lang == "instrumental";
    if cand_inst != seed_inst {
        0.30
    } else {
        0.0
    }
}

/// Soft CLAP cross-genre guardrail for `AutoDj` and `Related`: gently penalizes tracks
/// with zero genre affinity to all seeds when both sides have known genres.
pub fn genre_mismatch_penalty(
    candidate: &CandidateTrack,
    cand_cls: Option<&TrackClassification>,
    seeds: &[(&CandidateTrack, Option<&TrackClassification>, f32)],
    profile: RecommendProfile,
    has_explicit_genre_filter: bool,
) -> f32 {
    if has_explicit_genre_filter
        || !matches!(
            profile,
            RecommendProfile::AutoDj | RecommendProfile::Related
        )
    {
        return 0.0;
    }
    let Some(cg) = candidate_primary_genre(candidate, cand_cls) else {
        return 0.0;
    };
    let mut saw_seed_genre = false;
    let mut max_sim = 0.0_f32;
    for &(seed, seed_cls, _) in seeds {
        if let Some(sg) = candidate_primary_genre(seed, seed_cls) {
            saw_seed_genre = true;
            max_sim = max_sim.max(genre_similarity(cg, sg));
        }
    }
    if saw_seed_genre && max_sim <= 0.0 {
        0.12
    } else {
        0.0
    }
}

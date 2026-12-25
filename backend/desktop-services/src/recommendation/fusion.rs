use crate::recommendation::mmr::ScoredCandidate;
use crate::recommendation::scoring::{
    avg_meta_similarity, candidate_language, dsp_similarity, genre_mismatch_penalty,
    language_isolation_penalty, recent_penalty, rediscovery_score, skip_penalty,
};
use crate::recommendation::types::{
    CandidateTrack, DspAudioFeatures, RecommendDebugReason, RecommendProfile, RecommendRequest,
    RecommendWeightsAndConstraints,
};
use music_local_store::TrackClassification;
use std::collections::HashMap;

const MS_PER_DAY: i64 = 24 * 60 * 60 * 1000;
const HERO_SEED_DAYS: i64 = 30;

#[allow(clippy::too_many_arguments)]
pub(crate) fn fuse_candidate<'a>(
    track: &'a CandidateTrack,
    cls: Option<&TrackClassification>,
    seed_refs: &[(&CandidateTrack, Option<&TrackClassification>, f32)],
    clap_scores: Option<&HashMap<String, f32>>,
    i2v_scores: Option<&HashMap<String, f32>>,
    seed_dsp: Option<&DspAudioFeatures>,
    seed_inst: Option<bool>,
    has_lang_filter: bool,
    has_genre_filter: bool,
    profile: RecommendProfile,
    weights: &RecommendWeightsAndConstraints,
    now_ms: i64,
) -> ScoredCandidate<'a> {
    let mut reasons = Vec::new();
    let clap_sim = clap_scores
        .and_then(|m| m.get(&track.track_id))
        .map(|&s| ((s + 1.0) * 0.5).clamp(0.0, 1.0));
    let dsp_sim = if clap_sim.is_none() {
        match (seed_dsp, track.dsp_features.as_ref()) {
            (Some(a), Some(b)) => Some(dsp_similarity(a, b)),
            _ => None,
        }
    } else {
        None
    };
    let i2v_sim = i2v_scores
        .and_then(|m| m.get(&track.track_id))
        .map(|&s| ((s + 1.0) * 0.5).clamp(0.0, 1.0));
    let meta_sim = avg_meta_similarity(track, cls, seed_refs);
    let redisc = rediscovery_score(track, now_ms);

    let (mut weighted_sum, mut active_w) = (0.0_f32, 0.0_f32);
    if let Some(sim) = clap_sim.or(dsp_sim) {
        if weights.clap_weight > 0.0 {
            weighted_sum += weights.clap_weight * sim;
            active_w += weights.clap_weight;
            reasons.push(if clap_sim.is_some() {
                RecommendDebugReason::Clap
            } else {
                RecommendDebugReason::FallbackDsp
            });
        }
    }
    if let Some(sim) = i2v_sim {
        if weights.item2vec_weight > 0.0 {
            weighted_sum += weights.item2vec_weight * sim;
            active_w += weights.item2vec_weight;
            reasons.push(RecommendDebugReason::Item2vec);
        }
    }
    if weights.meta_weight > 0.0 {
        weighted_sum += weights.meta_weight * meta_sim;
        active_w += weights.meta_weight;
        reasons.push(RecommendDebugReason::Meta);
    }
    if weights.rediscovery_weight > 0.0 && redisc > 0.0 {
        weighted_sum += weights.rediscovery_weight * redisc;
        active_w += weights.rediscovery_weight;
        reasons.push(RecommendDebugReason::Rediscovery);
    }
    let base = if active_w > 0.0 {
        weighted_sum / active_w
    } else {
        meta_sim
    };
    let penalty = skip_penalty(track, now_ms)
        + recent_penalty(track, now_ms, weights.recent_cooldown_hours)
        + language_isolation_penalty(track, cls, seed_inst, has_lang_filter)
        + genre_mismatch_penalty(track, cls, seed_refs, profile, has_genre_filter);
    ScoredCandidate {
        track,
        score: (base - penalty).clamp(0.0, 1.0),
        reasons,
        rediscovery: redisc,
    }
}

pub(crate) fn resolve_seeds(
    req: &RecommendRequest,
    candidates: &[CandidateTrack],
    by_id: &HashMap<&str, &CandidateTrack>,
    now_ms: i64,
) -> Vec<(String, f32)> {
    if !req.seed_track_ids.is_empty() {
        return req
            .seed_track_ids
            .iter()
            .enumerate()
            .filter(|(_, id)| by_id.contains_key(id.as_str()))
            .map(|(i, id)| {
                let w = if req.profile == RecommendProfile::AutoDj {
                    0.8_f32.powi(i as i32)
                } else {
                    1.0
                };
                (id.clone(), w)
            })
            .collect();
    }
    if req.profile != RecommendProfile::HomeHero {
        return Vec::new();
    }
    let cutoff = now_ms.saturating_sub(HERO_SEED_DAYS * MS_PER_DAY);
    let mut seeds: Vec<&CandidateTrack> = candidates
        .iter()
        .filter(|t| {
            let recent = t
                .last_played_at
                .or(t.stats.recent_played_at)
                .is_some_and(|ts| ts >= cutoff);
            recent && (t.stats.complete_count > 0 || t.play_count > 0 || t.favorite)
        })
        .collect();
    if seeds.is_empty() {
        seeds = candidates.iter().filter(|t| t.favorite).collect();
    }
    seeds.sort_by_key(|t| {
        std::cmp::Reverse(t.favorite as i64 * 10 + t.stats.complete_count as i64 * 2 + t.play_count)
    });
    seeds.truncate(12);
    seeds
        .into_iter()
        .map(|t| (t.track_id.clone(), 1.0))
        .collect()
}

pub(crate) fn mean_dsp(
    seeds: &[(&CandidateTrack, Option<&TrackClassification>, f32)],
) -> Option<DspAudioFeatures> {
    let (mut e, mut b, mut d, mut da, mut w) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for &(t, _, wt) in seeds {
        if let Some(f) = t.dsp_features.as_ref() {
            e += f.energy * wt;
            b += f.brightness * wt;
            d += f.dynamic_range * wt;
            da += f.danceability * wt;
            w += wt;
        }
    }
    (w > 0.0).then(|| DspAudioFeatures {
        energy: e / w,
        brightness: b / w,
        dynamic_range: d / w,
        danceability: da / w,
    })
}

pub(crate) fn seed_instrumental_flag(
    seeds: &[(&CandidateTrack, Option<&TrackClassification>, f32)],
) -> Option<bool> {
    let (mut inst, mut vocal) = (0usize, 0usize);
    for &(t, cls, _) in seeds {
        if let Some(lang) = candidate_language(t, cls) {
            if lang == "instrumental" {
                inst += 1;
            } else {
                vocal += 1;
            }
        }
    }
    match (inst > 0, vocal > 0) {
        (true, false) => Some(true),
        (false, true) => Some(false),
        _ => None,
    }
}

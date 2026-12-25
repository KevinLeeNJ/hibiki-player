use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::fusion::{
    fuse_candidate, mean_dsp, resolve_seeds, seed_instrumental_flag,
};
use crate::recommendation::index::VectorIndex;
use crate::recommendation::mmr::{aggregate_hero_albums, mmr_select, ScoredCandidate};
use crate::recommendation::scoring::{
    candidate_primary_genre, expand_genre_filter, matches_genre_filter, matches_language_filter,
};
use crate::recommendation::types::{
    CandidateTrack, RecommendAlbumItem, RecommendRequest, RecommendTrackItem,
    RecommendWeightsAndConstraints,
};
use music_local_store::{Store, TrackClassification};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const DEFAULT_CLAP_MODEL_VERSION: &str = "clap-htsat-v1";
const MS_PER_DAY: i64 = 24 * 60 * 60 * 1000;
const STATS_WINDOW_DAYS: i64 = 60;
const ONLY_SIMILAR_MIN_SCORE: f32 = 0.45;

#[derive(Clone)]
pub struct RecommendationService {
    pub clap_index: Arc<VectorIndex>,
    pub item2vec_index: Arc<VectorIndex>,
    pub clap_model_version: String,
}

impl Default for RecommendationService {
    fn default() -> Self {
        Self::new(
            Arc::new(VectorIndex::new()),
            Arc::new(VectorIndex::new()),
            DEFAULT_CLAP_MODEL_VERSION,
        )
    }
}

impl RecommendationService {
    pub fn new(
        clap_index: Arc<VectorIndex>,
        item2vec_index: Arc<VectorIndex>,
        clap_model_version: impl Into<String>,
    ) -> Self {
        Self {
            clap_index,
            item2vec_index,
            clap_model_version: clap_model_version.into(),
        }
    }

    pub fn recommend_songs_from_store(
        &self,
        store: &Store,
        req: &RecommendRequest,
    ) -> ServiceResult<Vec<RecommendTrackItem>> {
        let (candidates, classifications) = self.load_store_context(store, req)?;
        Ok(self.recommend_songs(req, &candidates, &classifications))
    }

    pub fn recommend_albums_from_store(
        &self,
        store: &Store,
        req: &RecommendRequest,
    ) -> ServiceResult<Vec<RecommendAlbumItem>> {
        let (candidates, classifications) = self.load_store_context(store, req)?;
        Ok(self.recommend_albums(req, &candidates, &classifications))
    }

    fn load_store_context(
        &self,
        store: &Store,
        req: &RecommendRequest,
    ) -> ServiceResult<(Vec<CandidateTrack>, HashMap<String, TrackClassification>)> {
        let now_ms = req.now_ms.unwrap_or_else(current_time_ms);
        let since = now_ms.saturating_sub(STATS_WINDOW_DAYS * MS_PER_DAY);
        let _ = self.clap_index.ensure_track_embeddings_loaded(
            store,
            &req.library_id,
            &self.clap_model_version,
        )?;
        let _ = self
            .item2vec_index
            .ensure_item2vec_loaded(store, &req.library_id)?;
        let tracks = store
            .list_tracks_for_recommendation(&req.library_id)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let stats_map = store
            .track_playback_stats(&req.library_id, since)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let classifications = store
            .list_track_classifications(&req.library_id)
            .map_err(|e| ServiceError::Storage(e.to_string()))?
            .into_iter()
            .map(|c| (c.track_id.clone(), c))
            .collect();
        let candidates = tracks
            .into_iter()
            .map(|t| {
                let st = stats_map.get(&t.id).cloned().unwrap_or_default();
                CandidateTrack::from_local_track(t, st)
            })
            .collect();
        Ok((candidates, classifications))
    }

    pub fn recommend_songs(
        &self,
        req: &RecommendRequest,
        candidates: &[CandidateTrack],
        classifications: &HashMap<String, TrackClassification>,
    ) -> Vec<RecommendTrackItem> {
        let limit = if req.limit == 0 {
            req.profile.default_limit()
        } else {
            req.limit
        };
        let mut weights = req.profile.default_weights();
        weights.apply_overrides(req.overrides.as_ref());
        let now_ms = req.now_ms.unwrap_or_else(current_time_ms);
        let (scored, seed_genres) =
            self.score_all(req, candidates, classifications, &weights, now_ms);
        let clap_snap = self.clap_index.snapshot();
        mmr_select(
            &scored,
            limit,
            req.profile,
            &seed_genres,
            &weights,
            clap_snap.as_deref(),
            classifications,
        )
        .into_iter()
        .map(|s| RecommendTrackItem {
            track_id: s.track.track_id.clone(),
            score: s.score,
            reasons: s.reasons,
        })
        .collect()
    }

    pub fn recommend_albums(
        &self,
        req: &RecommendRequest,
        candidates: &[CandidateTrack],
        classifications: &HashMap<String, TrackClassification>,
    ) -> Vec<RecommendAlbumItem> {
        let limit = if req.limit == 0 {
            req.profile.default_limit()
        } else {
            req.limit
        };
        let mut weights = req.profile.default_weights();
        weights.apply_overrides(req.overrides.as_ref());
        let now_ms = req.now_ms.unwrap_or_else(current_time_ms);
        let (scored, _) = self.score_all(req, candidates, classifications, &weights, now_ms);
        aggregate_hero_albums(&scored, candidates, limit, now_ms)
    }

    fn score_all<'a>(
        &self,
        req: &RecommendRequest,
        candidates: &'a [CandidateTrack],
        classifications: &HashMap<String, TrackClassification>,
        weights: &RecommendWeightsAndConstraints,
        now_ms: i64,
    ) -> (Vec<ScoredCandidate<'a>>, Vec<String>) {
        let by_id: HashMap<&str, &'a CandidateTrack> = candidates
            .iter()
            .map(|c| (c.track_id.as_str(), c))
            .collect();
        let weighted_seeds = resolve_seeds(req, candidates, &by_id, now_ms);
        let seed_refs: Vec<(&CandidateTrack, Option<&TrackClassification>, f32)> = weighted_seeds
            .iter()
            .filter_map(|(id, w)| Some((*by_id.get(id.as_str())?, classifications.get(id), *w)))
            .collect();
        let auto_hero_seeds = req.profile == super::types::RecommendProfile::HomeHero
            && req.seed_track_ids.is_empty();
        let mut exclude: HashSet<String> = req.exclude_track_ids.iter().cloned().collect();
        if !auto_hero_seeds {
            exclude.extend(weighted_seeds.iter().map(|(id, _)| id.clone()));
        }
        let genre_filter = expand_genre_filter(&req.genre_filter);
        let lang_filter: HashSet<String> = req
            .language_filter
            .iter()
            .map(|l| l.trim().to_ascii_lowercase())
            .filter(|l| !l.is_empty())
            .collect();

        let clap_snap = self.clap_index.snapshot();
        let i2v_snap = self.item2vec_index.snapshot();
        let clap_scores = clap_snap
            .as_ref()
            .and_then(|s| s.weighted_mean(&weighted_seeds).map(|q| s.score_map(&q)));
        let i2v_scores = i2v_snap
            .as_ref()
            .and_then(|s| s.weighted_mean(&weighted_seeds).map(|q| s.score_map(&q)));
        let seed_dsp = mean_dsp(&seed_refs);
        let seed_inst = seed_instrumental_flag(&seed_refs);

        let mut results = Vec::new();
        for track in candidates {
            if exclude.contains(&track.track_id) {
                continue;
            }
            let cls = classifications.get(&track.track_id);
            if !matches_genre_filter(track, cls, &genre_filter)
                || !matches_language_filter(track, cls, &lang_filter)
            {
                continue;
            }
            let item = fuse_candidate(
                track,
                cls,
                &seed_refs,
                clap_scores.as_ref(),
                i2v_scores.as_ref(),
                seed_dsp.as_ref(),
                seed_inst,
                !lang_filter.is_empty(),
                !genre_filter.is_empty(),
                req.profile,
                weights,
                now_ms,
            );
            if !req.only_similar || item.score >= ONLY_SIMILAR_MIN_SCORE {
                results.push(item);
            }
        }
        results.sort_by(|a, b| b.score.total_cmp(&a.score));
        let mut seed_genres: Vec<String> = seed_refs
            .iter()
            .filter_map(|&(t, c, _)| candidate_primary_genre(t, c).map(String::from))
            .collect();
        seed_genres.sort();
        seed_genres.dedup();
        (results, seed_genres)
    }
}

fn current_time_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

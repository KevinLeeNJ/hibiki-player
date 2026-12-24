use music_local_store::{LocalTrack, TrackPlaybackStats};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecommendProfile {
    AutoDj,
    Related,
    HomeHero,
}

impl RecommendProfile {
    pub fn default_weights(self) -> RecommendWeightsAndConstraints {
        match self {
            Self::AutoDj => RecommendWeightsAndConstraints {
                clap_weight: 0.40,
                item2vec_weight: 0.30,
                meta_weight: 0.20,
                rediscovery_weight: 0.05,
                mmr_lambda: 0.65,
                explore_ratio: 0.10,
                artist_cooldown: 3,
                max_per_album: 1,
                recent_cooldown_hours: 24,
            },
            Self::Related => RecommendWeightsAndConstraints {
                clap_weight: 0.55,
                item2vec_weight: 0.15,
                meta_weight: 0.30,
                rediscovery_weight: 0.00,
                mmr_lambda: 0.80,
                explore_ratio: 0.05,
                artist_cooldown: 1,
                max_per_album: 2,
                recent_cooldown_hours: 0,
            },
            Self::HomeHero => RecommendWeightsAndConstraints {
                clap_weight: 0.30,
                item2vec_weight: 0.35,
                meta_weight: 0.15,
                rediscovery_weight: 0.20,
                mmr_lambda: 0.55,
                explore_ratio: 0.15,
                artist_cooldown: 1,
                max_per_album: 1,
                recent_cooldown_hours: 168,
            },
        }
    }

    pub fn default_limit(self) -> usize {
        match self {
            Self::AutoDj => 10,
            Self::Related => 30,
            Self::HomeHero => 12,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendWeightsAndConstraints {
    pub clap_weight: f32,
    pub item2vec_weight: f32,
    pub meta_weight: f32,
    pub rediscovery_weight: f32,
    pub mmr_lambda: f32,
    pub explore_ratio: f32,
    pub artist_cooldown: usize,
    pub max_per_album: usize,
    pub recent_cooldown_hours: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendOverrides {
    pub clap_weight: Option<f32>,
    pub item2vec_weight: Option<f32>,
    pub meta_weight: Option<f32>,
    pub rediscovery_weight: Option<f32>,
    pub mmr_lambda: Option<f32>,
    pub explore_ratio: Option<f32>,
    pub artist_cooldown: Option<usize>,
    pub max_per_album: Option<usize>,
    pub recent_cooldown_hours: Option<u64>,
}

impl RecommendWeightsAndConstraints {
    pub fn apply_overrides(&mut self, overrides: Option<&RecommendOverrides>) {
        let Some(ov) = overrides else { return };
        if let Some(v) = ov.clap_weight {
            self.clap_weight = v.max(0.0);
        }
        if let Some(v) = ov.item2vec_weight {
            self.item2vec_weight = v.max(0.0);
        }
        if let Some(v) = ov.meta_weight {
            self.meta_weight = v.max(0.0);
        }
        if let Some(v) = ov.rediscovery_weight {
            self.rediscovery_weight = v.max(0.0);
        }
        if let Some(v) = ov.mmr_lambda {
            self.mmr_lambda = v.clamp(0.0, 1.0);
        }
        if let Some(v) = ov.explore_ratio {
            self.explore_ratio = v.clamp(0.0, 0.3);
        }
        if let Some(v) = ov.artist_cooldown {
            self.artist_cooldown = v;
        }
        if let Some(v) = ov.max_per_album {
            self.max_per_album = v.max(1);
        }
        if let Some(v) = ov.recent_cooldown_hours {
            self.recent_cooldown_hours = v;
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendRequest {
    pub library_id: String,
    pub profile: RecommendProfile,
    #[serde(default)]
    pub seed_track_ids: Vec<String>,
    #[serde(default)]
    pub exclude_track_ids: Vec<String>,
    #[serde(default)]
    pub genre_filter: Vec<String>,
    #[serde(default)]
    pub language_filter: Vec<String>,
    pub limit: usize,
    #[serde(default)]
    pub overrides: Option<RecommendOverrides>,
    #[serde(default)]
    pub only_similar: bool,
    #[serde(default)]
    pub now_ms: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecommendDebugReason {
    Clap,
    Item2vec,
    Meta,
    Rediscovery,
    FallbackDsp,
    RemoteApi,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendTrackItem {
    pub track_id: String,
    pub score: f32,
    pub reasons: Vec<RecommendDebugReason>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendAlbumItem {
    pub album_id: String,
    pub score: f32,
    pub representative_track_ids: Vec<String>,
    pub reasons: Vec<RecommendDebugReason>,
}

/// Optional DSP acoustic features for cold-start fallback when CLAP vectors are absent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DspAudioFeatures {
    pub energy: f32,
    pub brightness: f32,
    pub dynamic_range: f32,
    pub danceability: f32,
}

/// Domain representation of a candidate track, decoupled from SQLite rows.
#[derive(Clone, Debug, PartialEq)]
pub struct CandidateTrack {
    pub track_id: String,
    pub album_id: String,
    pub artist_id: String,
    pub artist_name: String,
    pub genre: Option<String>,
    pub genres: Vec<String>,
    pub year: Option<i64>,
    pub bpm: Option<i64>,
    pub duration_ms: i64,
    pub has_cover: bool,
    pub favorite: bool,
    pub rating: Option<i64>,
    pub play_count: i64,
    pub last_played_at: Option<i64>,
    pub language: Option<String>,
    pub dsp_features: Option<DspAudioFeatures>,
    pub stats: TrackPlaybackStats,
}

impl CandidateTrack {
    pub fn from_local_track(track: LocalTrack, stats: TrackPlaybackStats) -> Self {
        Self {
            track_id: track.id,
            album_id: track.album_id,
            artist_id: track.artist_id,
            artist_name: track.artist_name,
            genre: track.genre,
            genres: track.genres,
            year: track.year,
            bpm: track.bpm,
            duration_ms: track.duration_ms,
            has_cover: track.cover_id.as_deref().is_some_and(|c| !c.is_empty()),
            favorite: track.favorite,
            rating: track.rating,
            play_count: track.play_count,
            last_played_at: track.last_played_at,
            language: None,
            dsp_features: None,
            stats,
        }
    }
}

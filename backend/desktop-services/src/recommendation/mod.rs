pub mod clap;
mod fusion;
pub mod genre_data;
pub mod genre_resolver;
pub mod genre_rules;
pub mod genre_taxonomy;
pub mod index;
pub mod item2vec;
pub mod language;
mod mmr;
pub mod rerank;
pub mod scoring;
pub mod types;

#[cfg(test)]
mod tests;

pub use clap::{
    build_remote_http_client, default_encoder, discover_ort_dylib, file_fingerprint,
    platform_ort_dylib_filename, platform_runtime_spec, resolve_mirror_base,
    AcousticProjectionEncoder, ClapBundleSpec, ClapEncoder, ClapExtractor, ClapJobState,
    ClapJobStatus, ClapModelManager, ClapModelSpec, ModelDownloadState, ModelDownloadStatus,
    OnnxClapEncoder, RemoteTrackAnalyzeInput, CLAP_EMBED_DIM, CLAP_MODEL_FILENAME,
    DEFAULT_CLAP_MODEL_VERSION, HF_CHINA_MIRROR, HF_GLOBAL_MIRROR, STAGE_ERROR, STAGE_IDLE,
    STAGE_MODEL, STAGE_READY, STAGE_RUNTIME, STAGE_VERIFYING,
};
pub use genre_resolver::{GenreResolveInput, GenreResolveOutcome, GenreResolver};
pub use genre_rules::{fold_to_target_genre, GENRE_MODEL_VERSION};
pub use genre_taxonomy::{
    build_track_classification, canonicalize_genre_id, is_parent_genre, normalize_genre_tag,
    parent_for_subgenre, MAX_SUB_GENRES,
};
pub use index::{dot_f32_i8, dot_i8_i8, VectorEntry, VectorIndex, VectorSnapshot};
pub use item2vec::{
    should_retrain, Item2VecConfig, Item2VecTrainSummary, Item2VecTrainer, ITEM2VEC_DIM_THRESHOLD,
    ITEM2VEC_EVENT_TRIGGER, ITEM2VEC_FIRST_MIN_EVENTS, ITEM2VEC_FIRST_MIN_PLAYLISTS,
    ITEM2VEC_LARGE_DIM, ITEM2VEC_PLAYLIST_COOLDOWN_MS, ITEM2VEC_SMALL_DIM,
};
pub use language::{
    detect_lyrics_language, language_from_genre, refine_pop_with_language, resolve_api_language,
    DetectedLanguage, LanguageDetection,
};
pub use rerank::RecommendationService;
pub use types::{
    CandidateTrack, DspAudioFeatures, RecommendAlbumItem, RecommendDebugReason, RecommendOverrides,
    RecommendProfile, RecommendRequest, RecommendTrackItem, RecommendWeightsAndConstraints,
};

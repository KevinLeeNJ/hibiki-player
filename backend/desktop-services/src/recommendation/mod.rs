pub mod clap;
mod fusion;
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
    DEFAULT_CLAP_MODEL_VERSION, GENRE_TABLE_FILENAME, HF_CHINA_MIRROR, HF_GLOBAL_MIRROR,
    STAGE_ERROR, STAGE_GENRE_TABLE, STAGE_IDLE, STAGE_MODEL, STAGE_READY, STAGE_RUNTIME,
    STAGE_VERIFYING,
};
pub use genre_taxonomy::{
    classify_track_embedding, default_prompt_templates, is_parent_genre, normalize_genre_tag,
    parent_for_subgenre, GenreTextTable, SerializableGenreTextTable, SerializableGenreVector,
    SubGenreDef, DEFAULT_SUB_GENRE_THRESHOLD, MAX_SUB_GENRES, PARENT_GENRES, SUB_GENRES,
};
pub use index::{dot_f32_i8, dot_i8_i8, VectorEntry, VectorIndex, VectorSnapshot};
pub use item2vec::{
    should_retrain, Item2VecConfig, Item2VecTrainSummary, Item2VecTrainer, ITEM2VEC_DIM_THRESHOLD,
    ITEM2VEC_EVENT_TRIGGER, ITEM2VEC_FIRST_MIN_EVENTS, ITEM2VEC_FIRST_MIN_PLAYLISTS,
    ITEM2VEC_LARGE_DIM, ITEM2VEC_PLAYLIST_COOLDOWN_MS, ITEM2VEC_SMALL_DIM,
};
pub use language::{
    detect_language, DetectedLanguage, LanguageDetection, INSTRUMENTAL_CLAP_THRESHOLD,
};
pub use rerank::RecommendationService;
pub use types::{
    CandidateTrack, DspAudioFeatures, RecommendAlbumItem, RecommendDebugReason, RecommendOverrides,
    RecommendProfile, RecommendRequest, RecommendTrackItem, RecommendWeightsAndConstraints,
};

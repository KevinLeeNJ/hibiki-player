use crate::recommendation::genre_data;
use crate::recommendation::language::DetectedLanguage;
use music_local_store::TrackClassification;

pub const MAX_SUB_GENRES: usize = 0;

pub fn parent_for_subgenre(sub_id: &str) -> Option<&'static str> {
    genre_data::taxonomy().parent_of(sub_id)
}

pub fn is_parent_genre(id: &str) -> bool {
    genre_data::taxonomy().is_parent(id)
}

/// Normalizes a raw genre string to a canonical parent genre ID via `taxonomy.json`.
pub fn normalize_genre_tag(raw: &str) -> Option<&'static str> {
    genre_data::taxonomy().canonical_parent(raw)
}

/// Normalizes a raw genre string to its exact canonical genre ID (parent or subgenre).
pub fn canonicalize_genre_id(raw: &str) -> Option<&'static str> {
    genre_data::taxonomy().canonicalize(raw)
}

#[allow(clippy::too_many_arguments)]
pub fn build_track_classification(
    library_id: &str,
    track_id: &str,
    model_version: &str,
    primary_genre: String,
    primary_score: f32,
    language: Option<DetectedLanguage>,
    language_source: Option<&'static str>,
    source: &str,
    updated_at: i64,
) -> TrackClassification {
    TrackClassification {
        library_id: library_id.to_string(),
        track_id: track_id.to_string(),
        model_version: model_version.to_string(),
        primary_genre,
        primary_score: primary_score.clamp(0.0, 1.0),
        sub_genres: Vec::new(),
        language: language.map(|l| l.as_str().to_string()),
        language_source: language_source.map(str::to_string),
        source: source.to_string(),
        is_locked: false,
        updated_at,
    }
}

use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::index::dot_f32_i8;
use music_local_store::{l2_normalize, QuantizedVector, SubGenreScore, TrackClassification};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

pub const DEFAULT_SUB_GENRE_THRESHOLD: f32 = 0.25;
pub const MAX_SUB_GENRES: usize = 2;

/// 18 canonical parent genres driving the home genre capsules and filtering.
pub const PARENT_GENRES: &[&str] = &[
    "pop",
    "rock",
    "electronic",
    "hiphop",
    "rnb",
    "jazz",
    "classical",
    "folk",
    "indie",
    "metal",
    "soundtrack",
    "ambient",
    "funk_soul",
    "blues",
    "country",
    "latin",
    "reggae",
    "instrumental",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SubGenreDef {
    pub id: &'static str,
    pub parent: &'static str,
}

const fn sg(id: &'static str, parent: &'static str) -> SubGenreDef {
    SubGenreDef { id, parent }
}

/// 90 curated subgenres mapped to the 18 parent genres.
pub const SUB_GENRES: &[SubGenreDef] = &[
    // pop (6)
    sg("city_pop", "pop"),
    sg("synth_pop", "pop"),
    sg("dance_pop", "pop"),
    sg("dream_pop", "pop"),
    sg("art_pop", "pop"),
    sg("bubblegum_pop", "pop"),
    // rock (7)
    sg("alt_rock", "rock"),
    sg("post_rock", "rock"),
    sg("shoegaze", "rock"),
    sg("prog_rock", "rock"),
    sg("punk_rock", "rock"),
    sg("classic_rock", "rock"),
    sg("math_rock", "rock"),
    // electronic (8)
    sg("synthwave", "electronic"),
    sg("house", "electronic"),
    sg("techno", "electronic"),
    sg("trance", "electronic"),
    sg("drum_and_bass", "electronic"),
    sg("dubstep", "electronic"),
    sg("idm", "electronic"),
    sg("future_bass", "electronic"),
    // hiphop (5)
    sg("boom_bap", "hiphop"),
    sg("trap", "hiphop"),
    sg("lofi_hiphop", "hiphop"),
    sg("cloud_rap", "hiphop"),
    sg("jazz_rap", "hiphop"),
    // rnb (5)
    sg("neo_soul", "rnb"),
    sg("contemporary_rnb", "rnb"),
    sg("alt_rnb", "rnb"),
    sg("quiet_storm", "rnb"),
    sg("new_jack_swing", "rnb"),
    // jazz (6)
    sg("bebop", "jazz"),
    sg("smooth_jazz", "jazz"),
    sg("jazz_fusion", "jazz"),
    sg("cool_jazz", "jazz"),
    sg("acid_jazz", "jazz"),
    sg("swing", "jazz"),
    // classical (6)
    sg("baroque", "classical"),
    sg("romantic", "classical"),
    sg("chamber", "classical"),
    sg("orchestral", "classical"),
    sg("minimalist_classical", "classical"),
    sg("opera", "classical"),
    // folk (5)
    sg("acoustic_folk", "folk"),
    sg("indie_folk", "folk"),
    sg("celtic_folk", "folk"),
    sg("singer_songwriter", "folk"),
    sg("traditional_folk", "folk"),
    // indie (5)
    sg("indie_pop", "indie"),
    sg("indie_rock", "indie"),
    sg("bedroom_pop", "indie"),
    sg("lo_fi_indie", "indie"),
    sg("jangle_pop", "indie"),
    // metal (5)
    sg("heavy_metal", "metal"),
    sg("prog_metal", "metal"),
    sg("post_metal", "metal"),
    sg("symphonic_metal", "metal"),
    sg("metalcore", "metal"),
    // soundtrack (5)
    sg("film_score", "soundtrack"),
    sg("anime", "soundtrack"),
    sg("game_ost", "soundtrack"),
    sg("musical", "soundtrack"),
    sg("epic_trailer", "soundtrack"),
    // ambient (5)
    sg("ambient_piano", "ambient"),
    sg("dark_ambient", "ambient"),
    sg("drone", "ambient"),
    sg("space_ambient", "ambient"),
    sg("chillwave", "ambient"),
    // funk_soul (4)
    sg("disco", "funk_soul"),
    sg("motown", "funk_soul"),
    sg("g_funk", "funk_soul"),
    sg("p_funk", "funk_soul"),
    // blues (4)
    sg("delta_blues", "blues"),
    sg("chicago_blues", "blues"),
    sg("blues_rock", "blues"),
    sg("electric_blues", "blues"),
    // country (3)
    sg("alt_country", "country"),
    sg("bluegrass", "country"),
    sg("country_pop", "country"),
    // latin (4)
    sg("bossa_nova", "latin"),
    sg("salsa", "latin"),
    sg("reggaeton", "latin"),
    sg("latin_jazz", "latin"),
    // reggae (3)
    sg("dub", "reggae"),
    sg("ska", "reggae"),
    sg("roots_reggae", "reggae"),
    // instrumental (4)
    sg("acoustic", "instrumental"),
    sg("solo_piano", "instrumental"),
    sg("post_classical", "instrumental"),
    sg("new_age", "instrumental"),
];

pub fn parent_for_subgenre(sub_id: &str) -> Option<&'static str> {
    SUB_GENRES
        .iter()
        .find(|def| def.id == sub_id)
        .map(|def| def.parent)
}

pub fn is_parent_genre(id: &str) -> bool {
    PARENT_GENRES.contains(&id)
}

pub fn default_prompt_templates(genre_id: &str) -> Vec<String> {
    let label = genre_id.replace('_', " ");
    vec![
        format!("a {label} song"),
        format!("this track is {label} music"),
    ]
}

/// Normalizes raw file-tag genre strings to a canonical parent genre ID for cold-start fallback.
pub fn normalize_genre_tag(raw: &str) -> Option<&'static str> {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return None;
    }
    let normalized = lower.replace(['-', ' '], "_");
    if let Some(&p) = PARENT_GENRES.iter().find(|&&p| p == normalized) {
        return Some(p);
    }
    if let Some(p) = parent_for_subgenre(&normalized) {
        return Some(p);
    }
    const RULES: &[(&[&str], &str)] = &[
        (&["hip hop", "hip-hop", "rap"], "hiphop"),
        (&["r&b", "rnb"], "rnb"),
        (&["funk", "soul", "disco"], "funk_soul"),
        (&["soundtrack", "ost", "anime"], "soundtrack"),
        (
            &["electronic", "edm", "techno", "house", "synth"],
            "electronic",
        ),
        (&["pop"], "pop"),
        (&["metal"], "metal"),
        (&["rock", "punk"], "rock"),
        (&["jazz"], "jazz"),
        (&["classical", "symphony", "piano"], "classical"),
        (&["folk", "acoustic"], "folk"),
        (&["indie"], "indie"),
        (&["ambient", "chill"], "ambient"),
        (&["blues"], "blues"),
        (&["country"], "country"),
        (&["latin", "bossa"], "latin"),
        (&["reggae", "dub"], "reggae"),
        (&["instrumental"], "instrumental"),
    ];
    for (needles, parent) in RULES {
        if needles.iter().any(|n| lower.contains(n)) {
            return Some(parent);
        }
    }
    if raw.contains("纯音乐") {
        return Some("instrumental");
    }
    None
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerializableGenreVector {
    pub id: String,
    pub scale: f32,
    pub values: Vec<i8>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerializableGenreTextTable {
    pub model_version: String,
    pub dim: usize,
    pub parents: Vec<SerializableGenreVector>,
    pub subgenres: Vec<SerializableGenreVector>,
}

/// Precomputed static CLAP text embeddings for the two-tier genre taxonomy.
#[derive(Clone, Debug)]
pub struct GenreTextTable {
    pub model_version: String,
    pub dim: usize,
    pub parents: HashMap<String, QuantizedVector>,
    pub subgenres: HashMap<String, QuantizedVector>,
}

impl GenreTextTable {
    pub fn from_serializable(raw: SerializableGenreTextTable) -> ServiceResult<Self> {
        if raw.dim == 0 {
            return Err(ServiceError::InvalidRequest(
                "genre table dim must be > 0".into(),
            ));
        }
        let mut parents = HashMap::with_capacity(raw.parents.len());
        for v in raw.parents {
            if v.values.len() == raw.dim && v.scale > 0.0 {
                parents.insert(
                    v.id,
                    QuantizedVector {
                        scale: v.scale,
                        values: v.values,
                    },
                );
            }
        }
        let mut subgenres = HashMap::with_capacity(raw.subgenres.len());
        for v in raw.subgenres {
            if v.values.len() == raw.dim && v.scale > 0.0 {
                subgenres.insert(
                    v.id,
                    QuantizedVector {
                        scale: v.scale,
                        values: v.values,
                    },
                );
            }
        }
        Ok(Self {
            model_version: raw.model_version,
            dim: raw.dim,
            parents,
            subgenres,
        })
    }

    pub fn load_from_bytes(bytes: &[u8]) -> ServiceResult<Self> {
        let raw: SerializableGenreTextTable = serde_json::from_slice(bytes)?;
        Self::from_serializable(raw)
    }

    pub fn load_from_path(path: &Path) -> ServiceResult<Self> {
        let bytes = std::fs::read(path)?;
        Self::load_from_bytes(&bytes)
    }
}

/// Scores an audio embedding against the two-tier genre text table, returning 1 primary parent
/// genre and up to `MAX_SUB_GENRES` subgenres meeting `sub_threshold`.
pub fn classify_track_embedding(
    library_id: &str,
    track_id: &str,
    audio_vec: &[f32],
    table: &GenreTextTable,
    sub_threshold: f32,
    updated_at: i64,
) -> ServiceResult<TrackClassification> {
    if audio_vec.len() != table.dim {
        return Err(ServiceError::InvalidRequest(
            "embedding dimension mismatch".into(),
        ));
    }
    let audio_norm = l2_normalize(audio_vec)
        .ok_or_else(|| ServiceError::InvalidRequest("zero-norm audio embedding".into()))?;

    let mut best_parent = ("pop".to_string(), f32::NEG_INFINITY);
    for (id, vec) in &table.parents {
        let score = dot_f32_i8(&audio_norm, vec.scale, &vec.values);
        if score > best_parent.1 {
            best_parent = (id.clone(), score);
        }
    }

    let mut sub_scores: Vec<SubGenreScore> = table
        .subgenres
        .iter()
        .map(|(id, vec)| SubGenreScore {
            id: id.clone(),
            score: dot_f32_i8(&audio_norm, vec.scale, &vec.values),
        })
        .filter(|s| s.score >= sub_threshold)
        .collect();
    sub_scores.sort_by(|a, b| b.score.total_cmp(&a.score));
    sub_scores.truncate(MAX_SUB_GENRES);

    Ok(TrackClassification {
        library_id: library_id.to_string(),
        track_id: track_id.to_string(),
        model_version: table.model_version.clone(),
        primary_genre: best_parent.0,
        primary_score: ((best_parent.1 + 1.0) * 0.5).clamp(0.0, 1.0),
        sub_genres: sub_scores,
        language: None,
        language_source: None,
        updated_at,
    })
}

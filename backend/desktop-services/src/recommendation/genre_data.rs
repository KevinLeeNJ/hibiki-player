use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;

const DEFAULT_TAXONOMY_JSON: &str = include_str!("../../../../shared-data/genre/taxonomy.json");
const DEFAULT_LANG_RULES_JSON: &str =
    include_str!("../../../../shared-data/genre/language-scene-rules.json");

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenreEntry {
    pub id: String,
    pub parent: Option<String>,
    pub order: usize,
    #[serde(default)]
    pub aliases: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxonomyData {
    pub version: u32,
    #[serde(default)]
    pub source_weights: HashMap<String, f32>,
    #[serde(default)]
    pub noise_tags: Vec<String>,
    #[serde(default)]
    pub url_noise_markers: Vec<String>,
    pub genres: Vec<GenreEntry>,
    #[serde(skip)]
    alias_lookup: HashMap<String, String>,
    #[serde(skip)]
    parent_lookup: HashMap<String, Option<String>>,
    #[serde(skip)]
    id_set: HashMap<String, usize>,
}

impl TaxonomyData {
    fn build_indexes(&mut self) {
        self.alias_lookup.clear();
        self.parent_lookup.clear();
        self.id_set.clear();
        for (idx, g) in self.genres.iter().enumerate() {
            self.id_set.insert(g.id.clone(), idx);
            self.parent_lookup.insert(g.id.clone(), g.parent.clone());
            self.alias_lookup.insert(compact_key(&g.id), g.id.clone());
            for alias in &g.aliases {
                let key = compact_key(alias);
                if !key.is_empty() {
                    self.alias_lookup.entry(key).or_insert_with(|| g.id.clone());
                }
            }
        }
    }

    pub fn entry(&self, id: &str) -> Option<&GenreEntry> {
        self.id_set.get(id).map(|&idx| &self.genres[idx])
    }

    pub fn is_parent(&self, id: &str) -> bool {
        matches!(self.parent_lookup.get(id), Some(None))
    }

    pub fn parent_of(&self, id: &str) -> Option<&str> {
        self.parent_lookup.get(id).and_then(|p| p.as_deref())
    }

    pub fn children_of(&self, parent_id: &str) -> Vec<&str> {
        self.genres
            .iter()
            .filter(|g| g.parent.as_deref() == Some(parent_id))
            .map(|g| g.id.as_str())
            .collect()
    }

    pub fn canonicalize(&self, raw: &str) -> Option<&str> {
        let key = compact_key(raw);
        if key.is_empty() {
            return None;
        }
        self.alias_lookup.get(&key).map(String::as_str)
    }

    pub fn canonical_parent(&self, raw: &str) -> Option<&str> {
        let id = self.canonicalize(raw)?;
        Some(self.parent_of(id).unwrap_or(id))
    }

    pub fn is_noise_tag(&self, raw: &str) -> bool {
        let lower = raw.trim().to_ascii_lowercase();
        if lower.is_empty() {
            return true;
        }
        if self.noise_tags.iter().any(|t| t == &lower) {
            return true;
        }
        if self
            .url_noise_markers
            .iter()
            .any(|m| lower.contains(m.as_str()))
            || lower.contains("://")
        {
            return true;
        }
        if lower.contains(':') && lower.chars().filter(char::is_ascii_digit).count() >= 4 {
            return true;
        }
        let dot_digits = lower
            .split('.')
            .filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
            .count();
        dot_digits >= 3
    }

    pub fn source_weight(&self, source: &str) -> f32 {
        let key = source.trim().to_ascii_lowercase();
        self.source_weights.get(&key).copied().unwrap_or(1.0)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompositionRule {
    pub when_primary: String,
    pub when_language: String,
    pub target_primary: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenePromotionRule {
    pub append_as_secondary: bool,
    pub fallback_primary: String,
    #[serde(default)]
    pub override_soundtrack: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageSceneRules {
    pub version: u32,
    pub instrumental_threshold: f32,
    #[serde(default)]
    pub cantonese_explicit_markers: Vec<String>,
    pub parenthesis_pairs: Vec<[char; 2]>,
    pub voicebanks: Vec<String>,
    #[serde(default)]
    pub exact_artist_voicebanks: Vec<String>,
    pub voicebank_markers: Vec<String>,
    #[serde(default)]
    pub soundtrack_scene_markers: HashMap<String, Vec<String>>,
    pub language_parse_aliases: HashMap<String, Vec<String>>,
    #[serde(default)]
    pub composition_rules: Vec<CompositionRule>,
    #[serde(default)]
    pub scene_promotion: HashMap<String, ScenePromotionRule>,
}

#[derive(Clone, Debug)]
pub struct GenreDataBundle {
    pub taxonomy: TaxonomyData,
    pub lang_rules: LanguageSceneRules,
}

static DEFAULT_BUNDLE: OnceLock<GenreDataBundle> = OnceLock::new();

pub fn compact_key(raw: &str) -> String {
    raw.trim()
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

fn parse_taxonomy(json: &str) -> Result<TaxonomyData, serde_json::Error> {
    let mut data: TaxonomyData = serde_json::from_str(json)?;
    data.build_indexes();
    Ok(data)
}

fn load_json_with_override<T, F>(
    override_dir: Option<&Path>,
    filename: &str,
    default_json: &str,
    parse: F,
) -> T
where
    F: Fn(&str) -> Result<T, serde_json::Error>,
{
    if let Some(dir) = override_dir {
        let candidate = dir.join("genre").join(filename);
        if candidate.is_file() {
            match std::fs::read_to_string(&candidate) {
                Ok(text) => match parse(&text) {
                    Ok(parsed) => return parsed,
                    Err(err) => {
                        eprintln!(
                            "[genre-data] invalid override {}: {err}; falling back to embedded default",
                            candidate.display()
                        );
                    }
                },
                Err(err) => {
                    eprintln!(
                        "[genre-data] failed reading override {}: {err}; falling back to embedded default",
                        candidate.display()
                    );
                }
            }
        }
    }
    parse(default_json).unwrap_or_else(|e| panic!("embedded {filename} must be valid JSON: {e}"))
}

pub fn load_bundle(override_dir: Option<&Path>) -> GenreDataBundle {
    let taxonomy = load_json_with_override(
        override_dir,
        "taxonomy.json",
        DEFAULT_TAXONOMY_JSON,
        parse_taxonomy,
    );
    let lang_rules = load_json_with_override(
        override_dir,
        "language-scene-rules.json",
        DEFAULT_LANG_RULES_JSON,
        |s| serde_json::from_str(s),
    );
    GenreDataBundle {
        taxonomy,
        lang_rules,
    }
}

pub fn default_bundle() -> &'static GenreDataBundle {
    DEFAULT_BUNDLE.get_or_init(|| load_bundle(None))
}

pub fn taxonomy() -> &'static TaxonomyData {
    &default_bundle().taxonomy
}

pub fn language_scene_rules() -> &'static LanguageSceneRules {
    &default_bundle().lang_rules
}

use crate::lyrics::model::{InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

const DURATION_TOLERANCE_SECONDS: f64 = 3.0;
const DURATION_PENALTY_SLOPE: f64 = 3.0;
const MAX_DURATION_PENALTY: f64 = 0.5;
const FUZZY_THRESHOLD: f64 = 0.6;
const FUZZY_DISTANCE: f64 = 100.0;

pub fn normalize_match_text(value: &str) -> String {
    let nfkc: String = value.nfkc().collect();
    let lower = nfkc.to_lowercase();
    lower.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn title_for_match_retry(name: &str) -> Option<String> {
    static HYPHEN_OR_PAREN: OnceLock<Regex> = OnceLock::new();
    static TRAILING_PAREN: OnceLock<Regex> = OnceLock::new();
    static FEAT_RE: OnceLock<Regex> = OnceLock::new();

    let hp =
        HYPHEN_OR_PAREN.get_or_init(|| Regex::new(r"[（(][^（）()]*[）)]|[-－]").expect("hp re"));
    let tp = TRAILING_PAREN.get_or_init(|| {
        Regex::new(r"(?i)\s*[（(]([^（）()]*)[）)](\s*[（(](?:feat\.?|ft\.?|featuring)\b[^（）()]*[）)])?\s*$")
            .expect("tp re")
    });
    let feat = FEAT_RE
        .get_or_init(|| Regex::new(r"(?i)\b(?:featuring|feat|ft)\.?\s*[^\s）)]").expect("feat re"));

    let hyphen_idx = hp
        .find_iter(name)
        .find(|m| m.as_str().chars().count() == 1)
        .map(|m| m.start());
    let title = match hyphen_idx {
        Some(idx) => name[..idx].trim(),
        None => name.trim(),
    };
    let stripped = if let Some(cap) = tp.captures(title) {
        let inner = cap.get(1).map_or("", |m| m.as_str());
        if !feat.is_match(inner) {
            let start = cap.get(0).map_or(title.len(), |m| m.start());
            let trailing_feat = cap.get(2).map_or("", |m| m.as_str());
            format!("{}{}", &title[..start], trailing_feat)
                .trim()
                .to_string()
        } else {
            title.to_string()
        }
    } else {
        title.to_string()
    };
    if !stripped.is_empty() && stripped != name.trim() {
        Some(stripped)
    } else {
        None
    }
}

fn core_title(value: &str) -> String {
    static PAREN_RE: OnceLock<Regex> = OnceLock::new();
    let re = PAREN_RE.get_or_init(|| Regex::new(r"[（(][^（）()]*[）)]").expect("paren re"));
    let norm = normalize_match_text(value);
    let no_paren = re.replace_all(&norm, "");
    no_paren.chars().filter(|c| c.is_alphanumeric()).collect()
}

fn artist_tokens(value: &str) -> Vec<String> {
    static SPLIT_RE: OnceLock<Regex> = OnceLock::new();
    let re = SPLIT_RE.get_or_init(|| {
        Regex::new(r"[,;/&、・•·]|\s+(?:feat\.?|ft\.?|with)\s+").expect("split re")
    });
    let norm = normalize_match_text(value);
    re.split(&norm)
        .map(|part| {
            part.chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
        })
        .filter(|t| !t.is_empty())
        .collect()
}

pub fn is_plausible_match(
    candidate: &InternetProviderLyricSearchResponse,
    params: &LyricSearchQuery,
) -> bool {
    let song_core = core_title(params.name.as_deref().unwrap_or(""));
    let cand_core = core_title(&candidate.name);
    if song_core.is_empty() || cand_core.is_empty() {
        return false;
    }
    if !song_core.contains(&cand_core) && !cand_core.contains(&song_core) {
        return false;
    }
    let song_artists = artist_tokens(params.artist.as_deref().unwrap_or(""));
    let cand_artists = artist_tokens(&candidate.artist);
    if song_artists.is_empty() || cand_artists.is_empty() {
        return true;
    }
    song_artists.iter().any(|t| cand_artists.contains(t))
}

pub fn duration_penalty(candidate_seconds: Option<f64>, song_seconds: Option<f64>) -> f64 {
    let (Some(cand), Some(song)) = (candidate_seconds, song_seconds) else {
        return 0.0;
    };
    if cand <= 0.0 || song <= 0.0 {
        return 0.0;
    }
    let diff = (cand - song).abs();
    if diff <= DURATION_TOLERANCE_SECONDS {
        return 0.0;
    }
    (((diff - DURATION_TOLERANCE_SECONDS) / song) * DURATION_PENALTY_SLOPE)
        .min(MAX_DURATION_PENALTY)
}

/// Fuse.js-compatible normalized fuzzy distance score in [0.0, 1.0].
/// Returns `None` when score > FUZZY_THRESHOLD (0.6).
fn fuzzy_field_score(pattern: &str, text: &str) -> Option<f64> {
    if pattern.is_empty() {
        return Some(0.0);
    }
    if text.is_empty() {
        return None;
    }
    if text == pattern {
        return Some(0.0);
    }
    if let Some(pos) = text.find(pattern) {
        let char_pos = text[..pos].chars().count() as f64;
        let loc_penalty = (char_pos / FUZZY_DISTANCE).min(1.0);
        let norm = field_norm(text);
        let score = (0.001 + loc_penalty * 0.1) * norm;
        return (score <= FUZZY_THRESHOLD).then_some(score);
    }
    let p_chars: Vec<char> = pattern.chars().collect();
    let t_chars: Vec<char> = text.chars().collect();
    let dist = best_substring_edit_distance(&p_chars, &t_chars);
    let raw_score = (dist as f64) / (p_chars.len().max(1) as f64);
    let score = raw_score * field_norm(text);
    (score <= FUZZY_THRESHOLD).then_some(score)
}

fn field_norm(text: &str) -> f64 {
    let tokens = text.split_whitespace().count().max(1) as f64;
    (1.0 / tokens.sqrt()).clamp(0.5, 1.0)
}

fn best_substring_edit_distance(pattern: &[char], text: &[char]) -> usize {
    let m = pattern.len();
    let mut prev: Vec<usize> = vec![0; text.len() + 1];
    let mut curr: Vec<usize> = vec![0; text.len() + 1];
    for (i, &pc) in pattern.iter().enumerate() {
        curr[0] = i + 1;
        for (j, &tc) in text.iter().enumerate() {
            let cost = usize::from(pc != tc);
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev.into_iter().min().unwrap_or(m)
}

pub fn order_search_results(
    params: &LyricSearchQuery,
    results: &[InternetProviderLyricSearchResponse],
) -> Vec<InternetProviderLyricSearchResponse> {
    let norm_artist = params
        .artist
        .as_deref()
        .map(normalize_match_text)
        .filter(|s| !s.is_empty());
    let norm_name = params
        .name
        .as_deref()
        .map(normalize_match_text)
        .filter(|s| !s.is_empty());

    let mut scored: Vec<InternetProviderLyricSearchResponse> = match (&norm_artist, &norm_name) {
        (Some(artist_q), Some(name_q)) => {
            let mut by_id: HashMap<String, InternetProviderLyricSearchResponse> = HashMap::new();
            for item in results {
                let a_score = fuzzy_field_score(artist_q, &normalize_match_text(&item.artist));
                let n_score = fuzzy_field_score(name_q, &normalize_match_text(&item.name));
                if let (Some(a), Some(n)) = (a_score, n_score) {
                    let mut entry = item.clone();
                    entry.score = Some(a.max(n));
                    by_id.insert(item.id.clone(), entry);
                }
            }
            by_id.into_values().collect()
        }
        (Some(artist_q), None) => results
            .iter()
            .filter_map(|item| {
                let s = fuzzy_field_score(artist_q, &normalize_match_text(&item.artist))?;
                let mut entry = item.clone();
                entry.score = Some(s);
                Some(entry)
            })
            .collect(),
        (None, Some(name_q)) => results
            .iter()
            .filter_map(|item| {
                let s = fuzzy_field_score(name_q, &normalize_match_text(&item.name))?;
                let mut entry = item.clone();
                entry.score = Some(s);
                Some(entry)
            })
            .collect(),
        (None, None) => Vec::new(),
    };

    for item in &mut scored {
        let base = item.score.unwrap_or(0.0);
        item.score = Some(base + duration_penalty(item.duration, params.duration));
    }

    scored.sort_by(|a, b| {
        let a_sync = i32::from(a.is_sync == Some(true));
        let b_sync = i32::from(b.is_sync == Some(true));
        b_sync
            .cmp(&a_sync)
            .then_with(|| a.score.unwrap_or(0.0).total_cmp(&b.score.unwrap_or(0.0)))
    });
    scored
}

pub fn select_word_level_candidates(
    excluded_sources: &[LyricSource],
    max_score: f64,
    ranked: &[InternetProviderLyricSearchResponse],
) -> Vec<InternetProviderLyricSearchResponse> {
    let mut seen: HashSet<LyricSource> = excluded_sources.iter().copied().collect();
    let mut fallbacks = Vec::new();
    for candidate in ranked {
        if candidate.score.unwrap_or(1.0) > max_score {
            continue;
        }
        if seen.insert(candidate.source) {
            fallbacks.push(candidate.clone());
        }
    }
    fallbacks
}

pub fn select_word_level_fallbacks(
    best_match: &InternetProviderLyricSearchResponse,
    max_score: f64,
    ranked: &[InternetProviderLyricSearchResponse],
) -> Vec<InternetProviderLyricSearchResponse> {
    select_word_level_candidates(&[best_match.source], max_score, ranked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_retry_strips_translation_and_preserves_feat() {
        assert_eq!(
            title_for_match_retry("夜に駆ける (奔向夜晚)"),
            Some("夜に駆ける".into())
        );
        assert_eq!(
            title_for_match_retry("Song (Translation) (feat. Guest)"),
            Some("Song (feat. Guest)".into())
        );
        assert_eq!(title_for_match_retry("Song (feat. Guest)"), None);
        assert_eq!(
            title_for_match_retry("Title - Live Ver"),
            Some("Title".into())
        );
    }

    #[test]
    fn plausibility_gate_and_duration_ranking() {
        let params = LyricSearchQuery {
            album: None,
            artist: Some("YOASOBI".into()),
            duration: Some(200.0),
            name: Some("Idol".into()),
        };
        let exact = InternetProviderLyricSearchResponse {
            artist: "YOASOBI".into(),
            duration: Some(201.0),
            id: "1".into(),
            is_sync: Some(true),
            name: "Idol".into(),
            score: None,
            source: LyricSource::NetEase,
        };
        let wrong_len = InternetProviderLyricSearchResponse {
            artist: "YOASOBI".into(),
            duration: Some(290.0),
            id: "2".into(),
            is_sync: Some(true),
            name: "Idol".into(),
            score: None,
            source: LyricSource::QqMusic,
        };
        assert!(is_plausible_match(&exact, &params));
        let ordered = order_search_results(&params, &[wrong_len, exact]);
        assert_eq!(ordered[0].id, "1");
        assert!(ordered[0].score.unwrap() < ordered[1].score.unwrap());
    }
}

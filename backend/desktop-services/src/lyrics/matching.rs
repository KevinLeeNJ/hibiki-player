use crate::lyrics::matching_parse::{
    artist_tokens, compact_alnum, extract_version_tags, normalize_folded, parse_title_structure,
    VersionTag,
};
pub use crate::lyrics::matching_parse::{normalize_match_text, title_for_match_retry};
use crate::lyrics::model::{InternetProviderLyricSearchResponse, LyricSearchQuery, LyricSource};
use std::collections::{HashMap, HashSet};

const DURATION_TOLERANCE_SECONDS: f64 = 3.0;
const DURATION_PENALTY_SLOPE: f64 = 3.0;
const MAX_DURATION_PENALTY: f64 = 0.5;
const FUZZY_THRESHOLD: f64 = 0.6;
const FUZZY_DISTANCE: f64 = 100.0;
const TITLE_ONLY_DURATION_TOLERANCE_SECONDS: f64 = 3.0;
const TITLE_ONLY_MAX_SCORE: f64 = 0.25;

pub fn extract_title_variants(name: &str) -> Vec<String> {
    parse_title_structure(name).variants
}

pub fn extract_core_title(name: &str) -> String {
    parse_title_structure(name).core
}

pub fn extract_primary_artist_display(artist: &str) -> Option<String> {
    let re_parts: Vec<&str> = artist
        .split([',', ';', '/', '&', '、', '・', '•', '·', '×', '+'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let first = re_parts.first()?;
    let lower = first.to_lowercase();
    for sep in [
        " feat. ",
        " feat ",
        " ft. ",
        " ft ",
        " featuring ",
        " with ",
    ] {
        if let Some(pos) = lower.find(sep) {
            let head = first[..pos].trim();
            if !head.is_empty() {
                return Some(head.to_string());
            }
        }
    }
    Some((*first).to_string())
}

fn candidate_title_variants(
    cand: &InternetProviderLyricSearchResponse,
) -> (Vec<String>, HashSet<VersionTag>) {
    let mut variants = Vec::new();
    let mut tags = HashSet::new();
    let parsed_main = parse_title_structure(&cand.name);
    tags.extend(parsed_main.version_tags);
    variants.extend(parsed_main.variants);
    for alias in &cand.aliases {
        let parsed = parse_title_structure(alias);
        tags.extend(parsed.version_tags);
        for v in parsed.variants {
            if !variants
                .iter()
                .any(|e| compact_alnum(e) == compact_alnum(&v))
            {
                variants.push(v);
            }
        }
    }
    tags.extend(extract_version_tags(&cand.artist));
    (variants, tags)
}

fn query_artist_token_set(params: &LyricSearchQuery, embedded_artists: &[String]) -> Vec<String> {
    let mut tokens = Vec::new();
    if let Some(a) = params.artist.as_deref() {
        for tok in artist_tokens(a) {
            if !tokens.contains(&tok) {
                tokens.push(tok);
            }
        }
    }
    for emb in embedded_artists {
        for tok in artist_tokens(emb) {
            if !tokens.contains(&tok) {
                tokens.push(tok);
            }
        }
    }
    tokens
}

fn artist_set_score(
    query_tokens: &[String],
    cand_artist: &str,
    cand_embedded: &[String],
) -> Option<f64> {
    if query_tokens.is_empty() {
        return Some(0.0);
    }
    let mut cand_tokens = artist_tokens(cand_artist);
    for emb in cand_embedded {
        for tok in artist_tokens(emb) {
            if !cand_tokens.contains(&tok) {
                cand_tokens.push(tok);
            }
        }
    }
    if cand_tokens.is_empty() {
        return None;
    }
    let exact_overlap = query_tokens
        .iter()
        .filter(|q| cand_tokens.contains(q))
        .count();
    if exact_overlap > 0 {
        let bonus =
            if exact_overlap > 1 || exact_overlap == query_tokens.len().min(cand_tokens.len()) {
                0.0
            } else {
                0.02
            };
        return Some(bonus);
    }
    let mut best: Option<f64> = None;
    for q in query_tokens {
        for c in &cand_tokens {
            if let Some(s) = fuzzy_field_score(q, c) {
                if s <= 0.35 {
                    best = Some(best.map_or(s, |prev| prev.min(s)));
                }
            }
        }
    }
    best
}

pub fn version_mismatch_penalty(
    query_tags: &HashSet<VersionTag>,
    cand_tags: &HashSet<VersionTag>,
) -> f64 {
    let mut penalty: f64 = 0.0;
    for tag in cand_tags {
        if query_tags.contains(tag) {
            continue;
        }
        match tag {
            VersionTag::Instrumental | VersionTag::Cover => penalty = penalty.max(0.45),
            VersionTag::Live | VersionTag::Remix => penalty = penalty.max(0.25),
        }
    }
    penalty
}

fn has_disqualifying_version_mismatch(
    query_tags: &HashSet<VersionTag>,
    cand_tags: &HashSet<VersionTag>,
) -> bool {
    cand_tags.iter().any(|t| !query_tags.contains(t))
}

fn best_title_variant_score(query_variants: &[String], cand_variants: &[String]) -> Option<f64> {
    let mut best: Option<f64> = None;
    for qv in query_variants {
        let q_norm = normalize_folded(qv);
        let q_compact = compact_alnum(qv);
        if q_compact.is_empty() {
            continue;
        }
        for cv in cand_variants {
            let c_norm = normalize_folded(cv);
            let c_compact = compact_alnum(cv);
            if c_compact.is_empty() {
                continue;
            }
            if q_compact == c_compact {
                return Some(0.0);
            }
            if let Some(s) = fuzzy_field_score(&q_norm, &c_norm) {
                best = Some(best.map_or(s, |prev| prev.min(s)));
            }
            if let Some(s) = fuzzy_field_score(&q_compact, &c_compact) {
                best = Some(best.map_or(s, |prev| prev.min(s)));
            }
        }
    }
    best
}

pub fn is_plausible_match(
    candidate: &InternetProviderLyricSearchResponse,
    params: &LyricSearchQuery,
) -> bool {
    let parsed_query = parse_title_structure(params.name.as_deref().unwrap_or(""));
    let (cand_variants, _) = candidate_title_variants(candidate);
    let title_ok = parsed_query.variants.iter().any(|qv| {
        let qc = compact_alnum(qv);
        !qc.is_empty()
            && cand_variants.iter().any(|cv| {
                let cc = compact_alnum(cv);
                !cc.is_empty() && (qc.contains(&cc) || cc.contains(&qc))
            })
    });
    if !title_ok {
        return false;
    }
    let query_artists = query_artist_token_set(params, &parsed_query.embedded_artists);
    let parsed_cand = parse_title_structure(&candidate.name);
    let cand_artists = artist_tokens(&candidate.artist);
    if query_artists.is_empty() || cand_artists.is_empty() {
        return true;
    }
    artist_set_score(
        &query_artists,
        &candidate.artist,
        &parsed_cand.embedded_artists,
    )
    .is_some()
}

pub fn is_plausible_title_only_match(
    candidate: &InternetProviderLyricSearchResponse,
    params: &LyricSearchQuery,
) -> bool {
    let (Some(cand_dur), Some(song_dur)) = (candidate.duration, params.duration) else {
        return false;
    };
    if cand_dur <= 0.0 || song_dur <= 0.0 {
        return false;
    }
    if (cand_dur - song_dur).abs() > TITLE_ONLY_DURATION_TOLERANCE_SECONDS {
        return false;
    }
    let parsed_query = parse_title_structure(params.name.as_deref().unwrap_or(""));
    let mut query_tags = parsed_query.version_tags.clone();
    if let Some(album) = params.album.as_deref() {
        query_tags.extend(extract_version_tags(album));
    }
    let (cand_variants, cand_tags) = candidate_title_variants(candidate);
    if has_disqualifying_version_mismatch(&query_tags, &cand_tags) {
        return false;
    }
    let Some(t_score) = best_title_variant_score(&parsed_query.variants, &cand_variants) else {
        return false;
    };
    t_score <= TITLE_ONLY_MAX_SCORE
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

pub fn is_word_level_capable(source: LyricSource) -> bool {
    matches!(
        source,
        LyricSource::Kugou | LyricSource::NetEase | LyricSource::QqMusic
    )
}

fn source_tie_priority(source: LyricSource) -> u8 {
    match source {
        LyricSource::QqMusic => 0,
        LyricSource::NetEase => 1,
        LyricSource::Kugou => 2,
        LyricSource::LrcLib => 3,
        LyricSource::SimpMusic => 4,
        LyricSource::Genius => 5,
        LyricSource::Bilibili => 6,
    }
}

pub fn order_search_results(
    params: &LyricSearchQuery,
    results: &[InternetProviderLyricSearchResponse],
) -> Vec<InternetProviderLyricSearchResponse> {
    let parsed_query = parse_title_structure(params.name.as_deref().unwrap_or(""));
    let mut query_tags = parsed_query.version_tags.clone();
    if let Some(album) = params.album.as_deref() {
        query_tags.extend(extract_version_tags(album));
    }
    let query_artists = query_artist_token_set(params, &parsed_query.embedded_artists);
    let has_name = !parsed_query.variants.is_empty();
    let has_artist = !query_artists.is_empty();

    if !has_name && !has_artist {
        return Vec::new();
    }

    let mut by_key: HashMap<(LyricSource, String), InternetProviderLyricSearchResponse> =
        HashMap::new();
    for item in results {
        let (cand_variants, cand_tags) = candidate_title_variants(item);
        let parsed_cand = parse_title_structure(&item.name);
        let base_score = match (has_artist, has_name) {
            (true, true) => {
                let a =
                    artist_set_score(&query_artists, &item.artist, &parsed_cand.embedded_artists);
                let n = best_title_variant_score(&parsed_query.variants, &cand_variants);
                match (a, n) {
                    (Some(as_), Some(ns)) => Some(as_.max(ns)),
                    _ => None,
                }
            }
            (true, false) => {
                artist_set_score(&query_artists, &item.artist, &parsed_cand.embedded_artists)
            }
            (false, true) => best_title_variant_score(&parsed_query.variants, &cand_variants),
            (false, false) => None,
        };
        let Some(base) = base_score else {
            continue;
        };
        let score = base
            + duration_penalty(item.duration, params.duration)
            + version_mismatch_penalty(&query_tags, &cand_tags);
        let key = (item.source, item.id.clone());
        let replace = by_key
            .get(&key)
            .is_none_or(|existing| score < existing.score.unwrap_or(f64::MAX));
        if replace {
            let mut entry = item.clone();
            entry.score = Some(score);
            by_key.insert(key, entry);
        }
    }

    let mut scored: Vec<InternetProviderLyricSearchResponse> = by_key.into_values().collect();
    scored.sort_by(|a, b| {
        let a_sync = i32::from(a.is_sync == Some(true));
        let b_sync = i32::from(b.is_sync == Some(true));
        let a_score = a.score.unwrap_or(0.0);
        let b_score = b.score.unwrap_or(0.0);
        b_sync
            .cmp(&a_sync)
            .then_with(|| {
                if (a_score - b_score).abs() < 1e-6 {
                    source_tie_priority(a.source).cmp(&source_tie_priority(b.source))
                } else {
                    a_score.total_cmp(&b_score)
                }
            })
            .then_with(|| a.id.cmp(&b.id))
    });
    scored
}

const MAX_FALLBACKS_PER_SOURCE: usize = 3;
const MAX_TOTAL_WORD_FALLBACKS: usize = 8;

pub fn select_word_level_candidates(
    excluded_sources: &[LyricSource],
    max_score: f64,
    ranked: &[InternetProviderLyricSearchResponse],
) -> Vec<InternetProviderLyricSearchResponse> {
    let excluded: HashSet<LyricSource> = excluded_sources.iter().copied().collect();
    select_word_level_candidates_excluding(&excluded, &[], max_score, ranked)
}

pub fn select_word_level_candidates_excluding(
    excluded_sources: &HashSet<LyricSource>,
    excluded_ids: &[(LyricSource, &str)],
    max_score: f64,
    ranked: &[InternetProviderLyricSearchResponse],
) -> Vec<InternetProviderLyricSearchResponse> {
    let mut per_source: HashMap<LyricSource, usize> = HashMap::new();
    let mut seen_keys: HashSet<(LyricSource, String)> = HashSet::new();
    let mut fallbacks = Vec::new();
    for candidate in ranked {
        if fallbacks.len() >= MAX_TOTAL_WORD_FALLBACKS {
            break;
        }
        if !is_word_level_capable(candidate.source) {
            continue;
        }
        if excluded_sources.contains(&candidate.source) {
            continue;
        }
        if excluded_ids
            .iter()
            .any(|(src, id)| *src == candidate.source && *id == candidate.id)
        {
            continue;
        }
        if candidate.score.unwrap_or(1.0) > max_score {
            continue;
        }
        let count = per_source.entry(candidate.source).or_insert(0);
        if *count >= MAX_FALLBACKS_PER_SOURCE {
            continue;
        }
        if seen_keys.insert((candidate.source, candidate.id.clone())) {
            *count += 1;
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
    select_word_level_candidates_excluding(
        &HashSet::new(),
        &[(best_match.source, best_match.id.as_str())],
        max_score,
        ranked,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(
        id: &str,
        name: &str,
        artist: &str,
        duration: Option<f64>,
        aliases: &[&str],
        source: LyricSource,
    ) -> InternetProviderLyricSearchResponse {
        InternetProviderLyricSearchResponse {
            aliases: aliases.iter().map(|s| (*s).into()).collect(),
            artist: artist.into(),
            duration,
            id: id.into(),
            is_sync: Some(true),
            name: name.into(),
            score: None,
            source,
        }
    }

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
    fn matches_vocaloid_credits_aliases_and_cjk_variants() {
        let params = LyricSearchQuery {
            album: None,
            artist: Some("DECO*27 feat. 初音未来".into()),
            duration: Some(158.0),
            name: Some("ラビットホール (兔子洞)".into()),
        };
        let exact = cand(
            "1",
            "ラビットホール",
            "DECO*27",
            Some(158.5),
            &["兔子洞", "Rabbit Hole"],
            LyricSource::NetEase,
        );
        let ordered = order_search_results(&params, &[exact]);
        assert_eq!(ordered.len(), 1);
        assert!(ordered[0].score.unwrap() < 0.1);
        assert!(is_plausible_match(&ordered[0], &params));

        // CJK folding: 千本樱 <-> 千本桜
        let s_params = LyricSearchQuery {
            album: None,
            artist: Some("黒うさP".into()),
            duration: Some(244.0),
            name: Some("千本樱".into()),
        };
        let jp_cand = cand(
            "2",
            "千本桜",
            "黒うさP",
            Some(244.0),
            &[],
            LyricSource::QqMusic,
        );
        let s_ordered = order_search_results(&s_params, &[jp_cand]);
        assert_eq!(s_ordered.len(), 1);
        assert!(s_ordered[0].score.unwrap() < 0.05);

        // Embedded 【初音ミク】 and inline feat. deduplicate cleanly to one embedded artist token
        let parsed = parse_title_structure("【初音ミク】砂の惑星 feat. 初音ミク");
        assert_eq!(parsed.core, "砂の惑星");
        assert_eq!(parsed.embedded_artists.len(), 1);
        assert_eq!(compact_alnum(&parsed.embedded_artists[0]), "初音ミク");
    }

    #[test]
    fn title_only_fallback_enforces_duration_and_rejects_covers_or_off_vocal() {
        let params = LyricSearchQuery {
            album: None,
            artist: Some("ハチ".into()),
            duration: Some(240.0),
            name: Some("砂の惑星".into()),
        };
        let ok = cand(
            "ok",
            "砂の惑星",
            "米津玄師",
            Some(241.5),
            &[],
            LyricSource::LrcLib,
        );
        let bad_dur = cand(
            "bad-dur",
            "砂の惑星",
            "米津玄師",
            Some(248.0),
            &[],
            LyricSource::LrcLib,
        );
        let cover = cand(
            "cover",
            "砂の惑星 (Cover)",
            "Someone",
            Some(240.0),
            &[],
            LyricSource::NetEase,
        );
        let inst = cand(
            "inst",
            "砂の惑星 (Off Vocal)",
            "ハチ",
            Some(240.0),
            &[],
            LyricSource::NetEase,
        );

        assert!(is_plausible_title_only_match(&ok, &params));
        assert!(!is_plausible_title_only_match(&bad_dur, &params));
        assert!(!is_plausible_title_only_match(&cover, &params));
        assert!(!is_plausible_title_only_match(&inst, &params));

        // Normal ranking penalizes Off Vocal below original
        let ranked = order_search_results(&params, &[inst, ok.clone()]);
        assert_eq!(ranked.len(), 1); // ok filtered out when artist is required
        let title_only_params = LyricSearchQuery {
            artist: None,
            ..params
        };
        let t_ranked = order_search_results(
            &title_only_params,
            &[
                cand(
                    "inst",
                    "砂の惑星 (Off Vocal)",
                    "ハチ",
                    Some(240.0),
                    &[],
                    LyricSource::NetEase,
                ),
                ok,
            ],
        );
        assert_eq!(t_ranked[0].id, "ok");
    }

    #[test]
    fn plausibility_gate_and_duration_ranking() {
        let params = LyricSearchQuery {
            album: None,
            artist: Some("YOASOBI".into()),
            duration: Some(200.0),
            name: Some("Idol".into()),
        };
        let exact = cand(
            "1",
            "Idol",
            "YOASOBI",
            Some(201.0),
            &[],
            LyricSource::NetEase,
        );
        let wrong_len = cand(
            "2",
            "Idol",
            "YOASOBI",
            Some(290.0),
            &[],
            LyricSource::QqMusic,
        );
        assert!(is_plausible_match(&exact, &params));
        let ordered = order_search_results(&params, &[wrong_len, exact]);
        assert_eq!(ordered[0].id, "1");
        assert!(ordered[0].score.unwrap() < ordered[1].score.unwrap());
    }

    #[test]
    fn word_level_fallbacks_keep_same_source_siblings_and_prioritize_word_sources() {
        let params = LyricSearchQuery {
            album: None,
            artist: Some("Orangestar, IA".into()),
            duration: Some(234.0),
            name: Some("Henceforth".into()),
        };
        let lrclib = cand(
            "lr-1",
            "Henceforth",
            "Orangestar",
            Some(234.0),
            &[],
            LyricSource::LrcLib,
        );
        let qq_line = cand(
            "qq-1",
            "Henceforth",
            "Orangestar",
            Some(234.0),
            &[],
            LyricSource::QqMusic,
        );
        let qq_word = cand(
            "qq-2",
            "Henceforth",
            "Orangestar",
            Some(234.0),
            &[],
            LyricSource::QqMusic,
        );
        let netease = cand(
            "ne-1",
            "Henceforth",
            "Orangestar",
            Some(234.0),
            &[],
            LyricSource::NetEase,
        );
        let ordered = order_search_results(&params, &[lrclib, netease, qq_word, qq_line]);
        assert_eq!(ordered[0].source, LyricSource::QqMusic);
        assert_eq!(ordered[0].id, "qq-1");

        let fallbacks = select_word_level_fallbacks(&ordered[0], 0.55, &ordered);
        let ids: Vec<&str> = fallbacks.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec!["qq-2", "ne-1"]);
    }
}

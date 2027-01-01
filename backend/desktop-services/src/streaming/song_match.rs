use super::clean::{clean_title, normalize_match_text, similarity_score};
use super::model::{SongAnchorHint, StreamingTrack};
use crate::lyrics::matching::title_for_match_retry;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

const MAX_DURATION_DIFF_MS: u64 = 5_000;
const MIN_TITLE_SIMILARITY: f32 = 0.72;
const MIN_CONTAIN_RATIO: f32 = 0.45;
const MIN_SCORE_WITH_DURATION: f32 = 65.0;
const MIN_SCORE_NO_DURATION: f32 = 55.0;

fn has_kana(s: &str) -> bool {
    s.chars()
        .any(|c| matches!(c as u32, 0x3040..=0x30FF | 0x31F0..=0x31FF))
}

fn has_han(s: &str) -> bool {
    s.chars().any(|c| matches!(c as u32, 0x4E00..=0x9FFF))
}

fn strip_trailing_translation_parens(mut current: String) -> String {
    static TRAILING_PAREN_RE: OnceLock<Regex> = OnceLock::new();
    static NOISE_INNER_RE: OnceLock<Regex> = OnceLock::new();
    let paren_re = TRAILING_PAREN_RE
        .get_or_init(|| Regex::new(r"\s*[（(]([^（）()]*)[）)]\s*$").expect("trailing paren re"));
    let noise_re = NOISE_INNER_RE.get_or_init(|| {
        Regex::new(r"(?i)ver\.?|explicit|remaster|live|edit|mix|ost|soundtrack|feat\.?|ft\.?|from |original version|原曲")
            .expect("noise inner re")
    });
    for _ in 0..3 {
        let Some(caps) = paren_re.captures(&current) else {
            break;
        };
        let Some(full) = caps.get(0) else { break };
        let head = current[..full.start()].trim();
        let inner = caps.get(1).map_or("", |m| m.as_str());
        if head.is_empty() {
            break;
        }
        let latin_head = head.chars().any(|c| c.is_ascii_alphabetic()) && !has_han(head);
        let translation_paren = (has_kana(head) || latin_head) && has_han(inner);
        if translation_paren || noise_re.is_match(inner) {
            current = head.to_string();
        } else {
            break;
        }
    }
    current
}

pub fn strip_song_title_noise(raw: &str) -> String {
    static OST_SUFFIX_RE: OnceLock<Regex> = OnceLock::new();
    static FEAT_TAIL_RE: OnceLock<Regex> = OnceLock::new();
    let cleaned = clean_title(raw);
    let ost_re = OST_SUFFIX_RE.get_or_init(|| {
        Regex::new(
            r"\s*[-－]\s*(?:《[^》]*》|TV动画|TVアニメ|电影|原曲[:：]|第\d+届|崩坏|梦幻西游).*$",
        )
        .expect("ost re")
    });
    let feat_tail_re = FEAT_TAIL_RE
        .get_or_init(|| Regex::new(r"(?i)\s+(?:feat\.?|ft\.?)\s+.*$").expect("feat re"));
    let mut current = ost_re.replace(&cleaned, "").trim().to_string();
    if current.is_empty() {
        current = cleaned;
    }
    current = strip_trailing_translation_parens(current);
    current = feat_tail_re.replace(&current, "").trim().to_string();
    for _ in 0..2 {
        match title_for_match_retry(&current) {
            Some(next) if !next.trim().is_empty() && next != current => {
                current = next;
            }
            _ => break,
        }
    }
    let trimmed = current.trim();
    if trimmed.is_empty() {
        raw.trim().to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn core_song_title(raw: &str) -> String {
    static OST_SUFFIX_RE: OnceLock<Regex> = OnceLock::new();
    static PAREN_RE: OnceLock<Regex> = OnceLock::new();
    static FEAT_RE: OnceLock<Regex> = OnceLock::new();
    let ost_re =
        OST_SUFFIX_RE.get_or_init(|| Regex::new(r"\s*[-－]\s*《[^》]*》.*$").expect("ost re"));
    let paren_re =
        PAREN_RE.get_or_init(|| Regex::new(r"[（(]([^（）()]*)[）)]").expect("paren re"));
    let feat_re =
        FEAT_RE.get_or_init(|| Regex::new(r"(?i)^\s*(?:featuring|feat|ft)\b").expect("feat re"));

    let cleaned = clean_title(raw);
    let no_ost = ost_re.replace(&cleaned, "");
    let no_paren = paren_re.replace_all(&no_ost, |caps: &regex::Captures<'_>| {
        let inner = caps.get(1).map_or("", |m| m.as_str());
        if feat_re.is_match(inner) {
            caps.get(0).map_or("", |m| m.as_str()).to_string()
        } else {
            " ".to_string()
        }
    });
    let core = normalize_match_text(&no_paren);
    if core.is_empty() {
        normalize_match_text(raw)
    } else {
        core
    }
}

pub fn is_unknown_album(name: &str) -> bool {
    let trimmed = name.trim().to_ascii_lowercase();
    trimmed.is_empty() || trimmed == "[unknown album]" || trimmed == "unknown album"
}

pub fn tokenize_artists(raw: &str) -> Vec<String> {
    static SPLIT_RE: OnceLock<Regex> = OnceLock::new();
    let re = SPLIT_RE.get_or_init(|| {
        Regex::new(r"(?i)[;；/／,，、&·•]|\s+(?:feat\.?|ft\.?|with)\s+").expect("artist split re")
    });
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for part in re.split(raw) {
        let norm = normalize_match_text(part);
        if !norm.is_empty() && seen.insert(norm.clone()) {
            out.push(norm);
        }
    }
    out
}

pub fn first_artist_hint(raw: Option<&str>) -> Option<String> {
    static FIRST_SPLIT_RE: OnceLock<Regex> = OnceLock::new();
    let re = FIRST_SPLIT_RE.get_or_init(|| {
        Regex::new(r"(?i)\s*[/／;；,，、]\s*|\s+(?:feat\.?|ft\.?|&|with)\s+")
            .expect("first artist split re")
    });
    raw.and_then(|s| {
        re.split(s)
            .map(str::trim)
            .find(|part| !part.is_empty())
            .map(String::from)
    })
}

fn title_pair_score(a: &str, b: &str) -> Option<f32> {
    if a.is_empty() || b.is_empty() {
        return None;
    }
    if a == b {
        return Some(45.0);
    }
    let a_len = a.chars().count() as f32;
    let b_len = b.chars().count() as f32;
    let ratio = a_len.min(b_len) / a_len.max(b_len);
    if (a.contains(b) || b.contains(a)) && ratio >= MIN_CONTAIN_RATIO {
        return Some(35.0);
    }
    let sim = similarity_score(a, b);
    (sim >= MIN_TITLE_SIMILARITY).then_some(sim * 35.0)
}

fn compute_title_score(query_title: &str, cand_title: &str) -> Option<f32> {
    let core_q = core_song_title(query_title);
    let core_c = core_song_title(cand_title);
    let norm_q = normalize_match_text(query_title);
    let norm_c = normalize_match_text(cand_title);
    let s1 = title_pair_score(&core_q, &core_c);
    let s2 = title_pair_score(&norm_q, &norm_c);
    match (s1, s2) {
        (Some(x), Some(y)) => Some(x.max(y)),
        (Some(x), None) | (None, Some(x)) => Some(x),
        (None, None) => None,
    }
}

fn compute_duration_score(query_ms: Option<u64>, cand_ms: Option<u64>) -> (Option<f32>, bool) {
    match (query_ms.filter(|&d| d > 0), cand_ms.filter(|&d| d > 0)) {
        (Some(q), Some(c)) => {
            let diff = q.abs_diff(c);
            if diff > MAX_DURATION_DIFF_MS {
                (None, true)
            } else if diff <= 1_500 {
                (Some(35.0), true)
            } else if diff <= 3_000 {
                (Some(28.0), true)
            } else {
                (Some(15.0), true)
            }
        }
        _ => (Some(10.0), false),
    }
}

fn token_matches(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    let a_len = a.chars().count();
    let b_len = b.chars().count();
    a_len >= 2 && b_len >= 2 && (a.contains(b) || b.contains(a))
}

fn compute_artist_bonus(query_artist: Option<&str>, cand_artists: &[String]) -> f32 {
    let Some(raw) = query_artist.filter(|s| !s.trim().is_empty()) else {
        return 0.0;
    };
    let q_tokens = tokenize_artists(raw);
    if q_tokens.is_empty() || cand_artists.is_empty() {
        return 0.0;
    }
    let c_tokens: Vec<String> = cand_artists
        .iter()
        .flat_map(|a| tokenize_artists(a))
        .collect();
    if c_tokens.is_empty() {
        return 0.0;
    }
    let overlap = q_tokens
        .iter()
        .filter(|qt| c_tokens.iter().any(|ct| token_matches(qt, ct)))
        .count();
    if overlap == 0 {
        0.0
    } else if overlap * 2 >= q_tokens.len().max(1) {
        15.0
    } else {
        10.0
    }
}

fn compute_album_bonus(query_album: Option<&str>, cand_album: Option<&str>) -> f32 {
    let (Some(qa), Some(ca)) = (query_album, cand_album) else {
        return 0.0;
    };
    if is_unknown_album(qa) || ca.trim().is_empty() {
        return 0.0;
    }
    if similarity_score(qa, ca) >= 0.75 {
        5.0
    } else {
        0.0
    }
}

pub fn score_song_candidate(query: &SongAnchorHint, cand: &StreamingTrack) -> Option<f32> {
    let title_score = compute_title_score(&query.title, &cand.title)?;
    let (dur_opt, has_both_durations) = compute_duration_score(query.duration_ms, cand.duration_ms);
    let duration_score = dur_opt?;
    let artist_bonus = compute_artist_bonus(query.artist.as_deref(), &cand.artists);
    let album_bonus = compute_album_bonus(query.album.as_deref(), cand.album.as_deref());
    let total = title_score + duration_score + artist_bonus + album_bonus;
    let accepted = if has_both_durations {
        total >= MIN_SCORE_WITH_DURATION
    } else {
        total >= MIN_SCORE_NO_DURATION && (artist_bonus > 0.0 || title_score >= 45.0)
    };
    accepted.then_some(total)
}

pub fn pick_best_song_candidate<'a>(
    query: &SongAnchorHint,
    candidates: &'a [StreamingTrack],
) -> Option<&'a StreamingTrack> {
    let mut best: Option<(f32, bool, &'a StreamingTrack)> = None;
    for cand in candidates {
        let Some(score) = score_song_candidate(query, cand) else {
            continue;
        };
        let has_rich = cand.cover_url.is_some() && cand.album_id.is_some();
        let replace = match best {
            None => true,
            Some((best_score, best_rich, _)) => {
                score > best_score + 1e-4
                    || ((score - best_score).abs() <= 1e-4 && has_rich && !best_rich)
            }
        };
        if replace {
            best = Some((score, has_rich, cand));
        }
    }
    best.map(|(_, _, track)| track)
}

pub fn pick_artist_id_from_tracks(artist_name: &str, tracks: &[StreamingTrack]) -> Option<String> {
    if tracks.is_empty() {
        return None;
    }
    let mut freq: HashMap<&str, usize> = HashMap::new();
    let mut all_pairs: Vec<(&str, &str)> = Vec::new();
    for track in tracks {
        let mut seen_in_track = HashSet::new();
        for (name, id) in track.artists.iter().zip(track.artist_ids.iter()) {
            let trimmed_id = id.trim();
            if trimmed_id.is_empty() {
                continue;
            }
            all_pairs.push((trimmed_id, name.as_str()));
            if seen_in_track.insert(trimmed_id) {
                *freq.entry(trimmed_id).or_insert(0) += 1;
            }
        }
    }
    if all_pairs.is_empty() {
        return None;
    }
    if tracks.len() >= 2 {
        if let Some((&id, &count)) = freq.iter().max_by_key(|(_, &c)| c) {
            if count >= 2 {
                return Some(id.to_string());
            }
        }
    }
    let single_track_only_artist = tracks.len() == 1
        && tracks[0].artists.len() == 1
        && tracks[0]
            .artist_ids
            .first()
            .is_some_and(|s| !s.trim().is_empty());
    if single_track_only_artist {
        return tracks[0].artist_ids.first().cloned();
    }
    let target = first_artist_hint(Some(artist_name)).unwrap_or_else(|| artist_name.to_string());
    let mut best: Option<(f32, &str)> = None;
    for (id, name) in all_pairs {
        let sim = similarity_score(&target, name);
        if best.is_none_or(|(bs, _)| sim > bs + 1e-4) {
            best = Some((sim, id));
        }
    }
    best.filter(|(s, _)| *s >= 0.45)
        .map(|(_, id)| id.to_string())
        .or_else(|| {
            (tracks.len() == 1 && tracks[0].artist_ids.len() == 1)
                .then(|| tracks[0].artist_ids[0].clone())
        })
}

#[cfg(test)]
mod genre_clean_tests {
    use super::*;

    #[test]
    fn strips_translation_parens_ost_tails_and_splits_primary_artist() {
        assert_eq!(strip_song_title_noise("たぶん（大概）"), "たぶん");
        assert_eq!(
            strip_song_title_noise("丑八怪-《如果我爱你》电视剧插曲"),
            "丑八怪"
        );
        assert_eq!(
            strip_song_title_noise("回レ! 雪月花-TV动画《機巧少女は傷つかない》片尾曲"),
            "回レ! 雪月花"
        );
        assert_eq!(
            first_artist_hint(Some("樱高轻音部 / 豊崎愛生 / 日笠阳子")),
            Some("樱高轻音部".into())
        );
        assert_eq!(
            first_artist_hint(Some("伍佰 & China Blue")),
            Some("伍佰".into())
        );
    }
}

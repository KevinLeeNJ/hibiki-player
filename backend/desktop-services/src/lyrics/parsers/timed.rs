use super::{
    align_overlays, bracket_line_re, build_overlay_track, match_overlay_by_time, parse_lrc_entries,
    word_line,
};
use crate::lyrics::model::{ParsedLyrics, SyncedWordCue, SynchronizedLyricLine, TimedTextEntry};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

fn yrc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\((\d+),(\d+),(\d+)\)([^()]*)").expect("yrc word re"))
}

fn qrc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\((\d+),(\d+)(?:,\d+)?\)").expect("qrc word re"))
}

fn krc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<(\d+),(\d+)(?:,\d+)?>([^<]*)").expect("krc word re"))
}

fn krc_lang_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[language:([^\]]*)\]").expect("krc lang re"))
}

pub fn parse_qrc_words(rest: &str) -> Vec<SyncedWordCue> {
    let tags: Vec<(i64, i64, usize, usize)> = qrc_word_re()
        .captures_iter(rest)
        .filter_map(|cap| {
            let m = cap.get(0)?;
            Some((
                cap[1].parse().ok()?,
                cap[2].parse().ok()?,
                m.start(),
                m.end(),
            ))
        })
        .collect();
    if tags.is_empty() {
        return Vec::new();
    }
    let mut chunks = Vec::with_capacity(tags.len() + 1);
    let mut cursor = 0;
    for &(_, _, start, end) in &tags {
        chunks.push(&rest[cursor..start]);
        cursor = end;
    }
    chunks.push(&rest[cursor..]);
    let prefers_leading =
        !chunks[0].trim().is_empty() && chunks[chunks.len() - 1].trim().is_empty();
    let prefers_trailing =
        chunks[0].trim().is_empty() && !chunks[chunks.len() - 1].trim().is_empty();

    let mut words = Vec::new();
    for (i, &(start_ms, dur_ms, _, _)) in tags.iter().enumerate() {
        let leading = chunks[i];
        let trailing = chunks[i + 1];
        let text = if prefers_leading {
            leading
        } else if prefers_trailing || (!trailing.trim().is_empty() && leading.trim().is_empty()) {
            trailing
        } else if !leading.trim().is_empty() && trailing.trim().is_empty() {
            leading
        } else if trailing.len() >= leading.len() {
            trailing
        } else {
            leading
        };
        if !text.is_empty() {
            words.push(SyncedWordCue {
                end_ms: start_ms + dur_ms,
                start_ms,
                text: text.to_string(),
            });
        }
    }
    words
}

pub fn parse_timed_track_entries(raw: &str) -> Vec<TimedTextEntry> {
    if raw.trim().is_empty() {
        return Vec::new();
    }
    let looks_like_qrc =
        raw.contains('(') && raw.lines().any(|l| bracket_line_re().is_match(l.trim()));
    if !looks_like_qrc {
        return parse_lrc_entries(raw);
    }
    let mut entries = Vec::new();
    for raw_line in raw.lines() {
        let Some(cap) = bracket_line_re().captures(raw_line.trim()) else {
            continue;
        };
        let text: String = parse_qrc_words(&cap[3])
            .into_iter()
            .map(|w| w.text)
            .collect();
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            entries.push(TimedTextEntry {
                start_ms: cap[1].parse().unwrap_or(0),
                text: trimmed.to_string(),
            });
        }
    }
    entries.sort_by_key(|e| e.start_ms);
    entries
}

pub fn parse_yrc(
    raw: &str,
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> ParsedLyrics {
    let mut lines = Vec::new();
    for raw_line in raw.lines() {
        let Some(cap) = bracket_line_re().captures(raw_line.trim()) else {
            continue;
        };
        let line_start: i64 = cap[1].parse().unwrap_or(0);
        let line_dur: i64 = cap[2].parse().unwrap_or(0);
        let words: Vec<SyncedWordCue> = yrc_word_re()
            .captures_iter(&cap[3])
            .map(|m| {
                let start_ms: i64 = m[1].parse().unwrap_or(0);
                let dur_ms: i64 = m[2].parse().unwrap_or(0);
                SyncedWordCue {
                    end_ms: start_ms + dur_ms,
                    start_ms,
                    text: m[4].to_string(),
                }
            })
            .collect();
        if words.is_empty() {
            continue;
        }
        let text: String = words.iter().map(|w| w.text.as_str()).collect();
        lines.push(word_line(line_start, line_dur, text, words));
    }
    lines.sort_by_key(|l| l.start_ms);
    let (translation, romanization) = align_overlays(&lines, translation_raw, romanization_raw);
    ParsedLyrics {
        lines,
        romanization,
        translation,
    }
}

pub fn parse_qrc(
    raw: &str,
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> ParsedLyrics {
    let mut lines = Vec::new();
    for raw_line in raw.lines() {
        let Some(cap) = bracket_line_re().captures(raw_line.trim()) else {
            continue;
        };
        let line_start: i64 = cap[1].parse().unwrap_or(0);
        let line_dur: i64 = cap[2].parse().unwrap_or(0);
        let words = parse_qrc_words(&cap[3]);
        if words.is_empty() {
            continue;
        }
        let text: String = words.iter().map(|w| w.text.as_str()).collect();
        lines.push(word_line(line_start, line_dur, text, words));
    }
    lines.sort_by_key(|l| l.start_ms);
    let (translation, romanization) = align_overlays(&lines, translation_raw, romanization_raw);
    ParsedLyrics {
        lines,
        romanization,
        translation,
    }
}

pub fn parse_krc(
    raw: &str,
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> ParsedLyrics {
    let (emb_roma, emb_trans) = decode_krc_embedded_tracks(raw);
    let mut lines = Vec::new();
    for raw_line in raw.lines() {
        let Some(cap) = bracket_line_re().captures(raw_line.trim()) else {
            continue;
        };
        let line_start: i64 = cap[1].parse().unwrap_or(0);
        let line_dur: i64 = cap[2].parse().unwrap_or(0);
        let content = &cap[3];
        let words: Vec<SyncedWordCue> = krc_word_re()
            .captures_iter(content)
            .map(|m| {
                let offset: i64 = m[1].parse().unwrap_or(0);
                let dur_ms: i64 = m[2].parse().unwrap_or(0);
                let start_ms = line_start + offset;
                SyncedWordCue {
                    end_ms: start_ms + dur_ms,
                    start_ms,
                    text: m[3].to_string(),
                }
            })
            .collect();
        if !words.is_empty() {
            let text: String = words.iter().map(|w| w.text.as_str()).collect();
            lines.push(word_line(line_start, line_dur, text, words));
        } else {
            let trimmed = content.trim();
            if !trimmed.is_empty() && !trimmed.starts_with('[') && !trimmed.starts_with('<') {
                lines.push(SynchronizedLyricLine {
                    cue_lines: None,
                    start_ms: line_start,
                    text: trimmed.to_string(),
                });
            }
        }
    }
    lines.sort_by_key(|l| l.start_ms);

    let ext_trans = translation_raw
        .map(|r| match_overlay_by_time(&lines, &parse_timed_track_entries(r)))
        .unwrap_or_default();
    let ext_roma = romanization_raw
        .map(|r| match_overlay_by_time(&lines, &parse_timed_track_entries(r)))
        .unwrap_or_default();

    let trans_texts: Vec<Option<String>> = (0..lines.len())
        .map(|i| {
            emb_trans
                .get(i)
                .filter(|s| !s.is_empty())
                .cloned()
                .or_else(|| ext_trans.get(i).cloned().flatten())
        })
        .collect();
    let roma_texts: Vec<Option<String>> = (0..lines.len())
        .map(|i| {
            emb_roma
                .get(i)
                .filter(|s| !s.is_empty())
                .cloned()
                .or_else(|| ext_roma.get(i).cloned().flatten())
        })
        .collect();

    ParsedLyrics {
        translation: build_overlay_track(&lines, &trans_texts),
        romanization: build_overlay_track(&lines, &roma_texts),
        lines,
    }
}

fn decode_krc_embedded_tracks(raw: &str) -> (Vec<String>, Vec<String>) {
    let Some(cap) = krc_lang_re().captures(raw) else {
        return (Vec::new(), Vec::new());
    };
    let mut padded = cap[1].trim().to_string();
    while !padded.len().is_multiple_of(4) {
        padded.push('=');
    }
    let Ok(bytes) = BASE64.decode(padded) else {
        return (Vec::new(), Vec::new());
    };
    let Ok(parsed) = serde_json::from_slice::<Value>(&bytes) else {
        return (Vec::new(), Vec::new());
    };
    let content = parsed.get("content").and_then(Value::as_array);
    (read_krc_track(content, 0), read_krc_track(content, 1))
}

fn read_krc_track(content: Option<&Vec<Value>>, kind: i64) -> Vec<String> {
    let Some(items) = content else {
        return Vec::new();
    };
    let Some(track) = items
        .iter()
        .find(|item| item.get("type").and_then(Value::as_i64) == Some(kind))
    else {
        return Vec::new();
    };
    let Some(lines) = track.get("lyricContent").and_then(Value::as_array) else {
        return Vec::new();
    };
    lines
        .iter()
        .map(|line| match line {
            Value::Array(parts) => parts
                .iter()
                .filter_map(Value::as_str)
                .collect::<String>()
                .trim()
                .to_string(),
            Value::String(s) => s.trim().to_string(),
            other => other.to_string().trim().to_string(),
        })
        .collect()
}

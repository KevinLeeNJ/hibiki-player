use super::{align_overlay, bracket_line_re, parse_lrc_entries, word_line};
use crate::lyrics::model::{ParsedLyrics, SyncedWordCue, SynchronizedLyricLine, TimedTextEntry};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

fn yrc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\((\d+),(\d+),\d+\)([^()]*)").expect("yrc word re"))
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

enum TimedFormat {
    Yrc,
    Qrc,
    Krc,
}

impl TimedFormat {
    fn words(&self, line_start: i64, content: &str) -> Vec<SyncedWordCue> {
        let (pattern, base_ms) = match self {
            Self::Yrc => (yrc_word_re(), 0),
            Self::Krc => (krc_word_re(), line_start),
            Self::Qrc => return parse_qrc_words(content),
        };
        pattern
            .captures_iter(content)
            .map(|m| {
                let (_, [start, duration, text]) = m.extract();
                let start_ms = base_ms + start.parse::<i64>().unwrap_or(0);
                let dur_ms: i64 = duration.parse().unwrap_or(0);
                SyncedWordCue {
                    end_ms: start_ms + dur_ms,
                    start_ms,
                    text: text.to_string(),
                }
            })
            .collect()
    }

    fn parse(
        self,
        raw: &str,
        translation_raw: Option<&str>,
        romanization_raw: Option<&str>,
    ) -> ParsedLyrics {
        let mut lines = Vec::new();
        for raw_line in raw.lines() {
            let Some(cap) = bracket_line_re().captures(raw_line.trim()) else {
                continue;
            };
            let start_ms = cap[1].parse().unwrap_or(0);
            let words = self.words(start_ms, &cap[3]);
            if !words.is_empty() {
                let text = words.iter().map(|w| w.text.as_str()).collect();
                lines.push(word_line(
                    start_ms,
                    cap[2].parse().unwrap_or(0),
                    text,
                    words,
                ));
            } else if matches!(self, Self::Krc) {
                let text = cap[3].trim();
                if !text.is_empty() && !text.starts_with(['[', '<']) {
                    lines.push(SynchronizedLyricLine {
                        cue_lines: None,
                        start_ms,
                        text: text.to_string(),
                    });
                }
            }
        }
        lines.sort_by_key(|line| line.start_ms);
        let (roma, trans) = match self {
            Self::Krc => decode_krc_embedded_tracks(raw),
            _ => (Vec::new(), Vec::new()),
        };
        ParsedLyrics {
            translation: align_overlay(&lines, translation_raw, trans),
            romanization: align_overlay(&lines, romanization_raw, roma),
            lines,
        }
    }
}

pub fn parse_yrc(
    raw: &str,
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> ParsedLyrics {
    TimedFormat::Yrc.parse(raw, translation_raw, romanization_raw)
}

pub fn parse_qrc(
    raw: &str,
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> ParsedLyrics {
    TimedFormat::Qrc.parse(raw, translation_raw, romanization_raw)
}

pub fn parse_krc(
    raw: &str,
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> ParsedLyrics {
    TimedFormat::Krc.parse(raw, translation_raw, romanization_raw)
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

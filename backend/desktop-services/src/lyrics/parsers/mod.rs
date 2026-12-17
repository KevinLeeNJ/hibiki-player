mod timed;

pub use timed::{parse_krc, parse_qrc, parse_qrc_words, parse_timed_track_entries, parse_yrc};

use crate::lyrics::model::{
    ParsedLyrics, SyncedCueLine, SyncedWordCue, SynchronizedLyricLine, SynchronizedLyrics,
    TimedTextEntry,
};
use regex::Regex;
use std::sync::OnceLock;

const OVERLAY_MATCH_WINDOW_MS: i64 = 1000;

fn lrc_time_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]").expect("lrc re"))
}

pub(super) fn bracket_line_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\[(\d+),(\d+)\](.*)$").expect("bracket re"))
}

pub fn lrc_tag_to_ms(minutes: &str, seconds: &str, fraction: Option<&str>) -> i64 {
    let mins: i64 = minutes.parse().unwrap_or(0);
    let secs: i64 = seconds.parse().unwrap_or(0);
    let frac_ms = fraction
        .and_then(|f| format!("0.{f}").parse::<f64>().ok())
        .map_or(0, |v| (v * 1000.0).round() as i64);
    (mins * 60 + secs) * 1000 + frac_ms
}

pub fn parse_lrc_entries(raw: &str) -> Vec<TimedTextEntry> {
    let re = lrc_time_re();
    let mut entries = Vec::new();
    for raw_line in raw.lines() {
        let line = raw_line.trim();
        let tags: Vec<_> = re.captures_iter(line).collect();
        if tags.is_empty() {
            continue;
        }
        let text = re.replace_all(line, "").trim().to_string();
        if text.is_empty() {
            continue;
        }
        for cap in tags {
            entries.push(TimedTextEntry {
                start_ms: lrc_tag_to_ms(&cap[1], &cap[2], cap.get(3).map(|m| m.as_str())),
                text: text.clone(),
            });
        }
    }
    entries.sort_by_key(|e| e.start_ms);
    entries
}

pub fn match_overlay_by_time(
    main_lines: &[SynchronizedLyricLine],
    overlay_entries: &[TimedTextEntry],
) -> Vec<Option<String>> {
    let mut result = vec![None; main_lines.len()];
    if main_lines.is_empty() || overlay_entries.is_empty() {
        return result;
    }
    let mut candidates: Vec<(i64, usize, usize)> = Vec::new();
    for (line_idx, line) in main_lines.iter().enumerate() {
        let min_time = line.start_ms - OVERLAY_MATCH_WINDOW_MS;
        let max_time = line.start_ms + OVERLAY_MATCH_WINDOW_MS;
        let start = overlay_entries.partition_point(|e| e.start_ms < min_time);
        for (entry_idx, entry) in overlay_entries.iter().enumerate().skip(start) {
            if entry.start_ms >= max_time {
                break;
            }
            let diff = (entry.start_ms - line.start_ms).abs();
            if diff < OVERLAY_MATCH_WINDOW_MS {
                candidates.push((diff, line_idx, entry_idx));
            }
        }
    }
    candidates.sort_unstable();
    let mut line_taken = vec![false; main_lines.len()];
    let mut entry_taken = vec![false; overlay_entries.len()];
    for (_, line_idx, entry_idx) in candidates {
        if line_taken[line_idx] || entry_taken[entry_idx] {
            continue;
        }
        line_taken[line_idx] = true;
        entry_taken[entry_idx] = true;
        result[line_idx] = Some(overlay_entries[entry_idx].text.clone());
    }
    result
}

pub fn build_overlay_track(
    main_lines: &[SynchronizedLyricLine],
    texts: &[Option<String>],
) -> Option<SynchronizedLyrics> {
    let mut track = Vec::new();
    for (line, text_opt) in main_lines.iter().zip(texts.iter()) {
        if let Some(text) = text_opt.as_deref().filter(|t| !t.is_empty()) {
            track.push(SynchronizedLyricLine {
                cue_lines: None,
                start_ms: line.start_ms,
                text: text.to_string(),
            });
        }
    }
    (!track.is_empty()).then_some(track)
}

pub(super) fn align_overlays(
    lines: &[SynchronizedLyricLine],
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> (Option<SynchronizedLyrics>, Option<SynchronizedLyrics>) {
    let translation = translation_raw.and_then(|raw| {
        build_overlay_track(
            lines,
            &match_overlay_by_time(lines, &parse_timed_track_entries(raw)),
        )
    });
    let romanization = romanization_raw.and_then(|raw| {
        build_overlay_track(
            lines,
            &match_overlay_by_time(lines, &parse_timed_track_entries(raw)),
        )
    });
    (translation, romanization)
}

pub(super) fn word_line(
    start_ms: i64,
    dur_ms: i64,
    text: String,
    words: Vec<SyncedWordCue>,
) -> SynchronizedLyricLine {
    SynchronizedLyricLine {
        cue_lines: Some(vec![SyncedCueLine {
            agent_id: None,
            end_ms: start_ms + dur_ms,
            index: 0,
            start_ms,
            value: text.clone(),
            words,
        }]),
        start_ms,
        text,
    }
}

pub fn parse_lrc(
    raw: &str,
    translation_raw: Option<&str>,
    romanization_raw: Option<&str>,
) -> ParsedLyrics {
    let lines: SynchronizedLyrics = parse_lrc_entries(raw)
        .into_iter()
        .map(|e| SynchronizedLyricLine {
            cue_lines: None,
            start_ms: e.start_ms,
            text: e.text,
        })
        .collect();
    let (translation, romanization) = align_overlays(&lines, translation_raw, romanization_raw);
    ParsedLyrics {
        lines,
        romanization,
        translation,
    }
}

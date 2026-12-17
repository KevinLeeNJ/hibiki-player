pub mod genius;
pub mod kugou;
pub mod lrclib;
pub mod netease;
pub mod qq;
pub mod simpmusic;

use crate::lyrics::model::{
    FullLyricsMetadata, LyricSource, LyricsResponse, ParsedLyrics, ProviderLyricsResult,
    SynchronizedLyrics,
};

fn has_word_cues(lines: &SynchronizedLyrics) -> bool {
    lines.iter().any(|line| {
        line.cue_lines
            .as_ref()
            .is_some_and(|cues| cues.iter().any(|cue| !cue.words.is_empty()))
    })
}

pub struct BuildResultArgs<'a> {
    pub artist: String,
    pub match_confidence: Option<f64>,
    pub name: String,
    pub offset_ms: Option<i64>,
    pub parsed: ParsedLyrics,
    pub raw_text: String,
    pub remote_id: String,
    pub source: LyricSource,
    pub source_format: &'a str,
}

pub fn build_provider_result(args: BuildResultArgs<'_>) -> ProviderLyricsResult {
    let synced = !args.parsed.lines.is_empty();
    let timing_granularity = if synced {
        Some(if has_word_cues(&args.parsed.lines) {
            "word".to_string()
        } else {
            "line".to_string()
        })
    } else {
        None
    };

    let lyrics = FullLyricsMetadata {
        artist: args.artist,
        lyrics: if synced {
            LyricsResponse::Synced(args.parsed.lines)
        } else {
            LyricsResponse::Unsynced(args.raw_text)
        },
        match_confidence: args.match_confidence,
        name: args.name,
        offset_ms: args.offset_ms,
        remote: true,
        remote_id: Some(args.remote_id),
        source: args.source,
        source_format: Some(if synced {
            args.source_format.to_string()
        } else {
            "text".to_string()
        }),
        timing_granularity,
    };

    ProviderLyricsResult {
        lyrics,
        romanization: args.parsed.romanization,
        translation: args.parsed.translation,
    }
}

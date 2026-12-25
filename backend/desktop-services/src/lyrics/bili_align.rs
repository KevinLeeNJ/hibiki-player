use crate::lyrics::matching_parse::{
    clean_bilibili_subtitle_text, compact_alnum, BilibiliExtractedMeta,
};
use crate::lyrics::model::{
    FullLyricsMetadata, LyricSource, LyricsArtistRef, LyricsResponse, LyricsSongMetadata,
    ProviderLyricsResult, RemoteLyricsAutoResult, SynchronizedLyricLine, TimedTextEntry,
};
use crate::streaming::providers::bilibili::{
    subtitle_lang_priority as subtitle_lang_rank, BilibiliLyricsContext, BilibiliSubtitleCue,
    BilibiliSubtitleKind, BilibiliSubtitleTrack,
};
use std::collections::HashMap;

pub const MIN_ANCHOR_PAIRS: usize = 3;
pub const MAX_ANCHOR_MAD_MS: i64 = 1_500;
pub const MIN_INTRO_OFFSET_MS: i64 = 1_500;
pub const MAX_AUTO_OFFSET_MS: i64 = 120_000;
pub const ANCHOR_SIMILARITY_THRESHOLD: f64 = 0.72;
pub const ANCHOR_MAX_DELTA_MS: i64 = 120_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OffsetAlignmentSource {
    Manual,
    AnchorMedian,
    IntroFallback,
    None,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OffsetAlignmentResult {
    pub offset_ms: Option<i64>,
    pub source: OffsetAlignmentSource,
    pub matched_anchors: usize,
    pub dispersion_ms: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AlignmentInput<'a> {
    pub lyric_lines: &'a [SynchronizedLyricLine],
    pub subtitle_lines: &'a [TimedTextEntry],
    pub intro_ms: Option<i64>,
    pub video_duration_ms: Option<i64>,
    pub lyric_duration_ms: Option<i64>,
    pub manual_offset_ms: Option<i64>,
}

#[derive(Clone, Debug, Default)]
pub struct BilibiliLyricsRequest<'a> {
    pub bvid: &'a str,
    pub cid: Option<u64>,
    pub auth_cookie: Option<&'a str>,
    pub intro_ms: Option<i64>,
    pub manual_offset_ms: Option<i64>,
}

#[derive(Clone, Debug, Default)]
pub struct BilibiliLyricsParams {
    pub context: BilibiliLyricsContext,
    pub subtitles: Vec<BilibiliSubtitleTrack>,
    pub intro_ms: Option<i64>,
    pub manual_offset_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BilibiliLyricsResolution {
    pub auto_offset_ms: Option<i64>,
    pub alignment: OffsetAlignmentResult,
    pub extracted: BilibiliExtractedMeta,
    pub result: RemoteLyricsAutoResult,
}

#[derive(Clone)]
struct NormalizedLine {
    start_ms: i64,
    key: String,
}

pub fn align_bilibili_offset(input: &AlignmentInput<'_>) -> OffsetAlignmentResult {
    if let Some(manual) = input.manual_offset_ms {
        return OffsetAlignmentResult {
            offset_ms: Some(manual),
            source: OffsetAlignmentSource::Manual,
            matched_anchors: 0,
            dispersion_ms: None,
        };
    }

    if let Some(anchor) = try_anchor_alignment(input.lyric_lines, input.subtitle_lines) {
        return anchor;
    }

    if let Some(offset) = estimate_intro_offset(
        input.intro_ms,
        input.video_duration_ms,
        input.lyric_duration_ms,
    ) {
        return OffsetAlignmentResult {
            offset_ms: Some(offset),
            source: OffsetAlignmentSource::IntroFallback,
            matched_anchors: 0,
            dispersion_ms: None,
        };
    }

    OffsetAlignmentResult {
        offset_ms: None,
        source: OffsetAlignmentSource::None,
        matched_anchors: 0,
        dispersion_ms: None,
    }
}

fn try_anchor_alignment(
    lyric_lines: &[SynchronizedLyricLine],
    subtitle_lines: &[TimedTextEntry],
) -> Option<OffsetAlignmentResult> {
    if lyric_lines.is_empty() || subtitle_lines.is_empty() {
        return None;
    }
    let lyrics = normalize_lyric_lines(lyric_lines);
    let subs = normalize_subtitle_lines(subtitle_lines);
    if lyrics.len() < MIN_ANCHOR_PAIRS || subs.len() < MIN_ANCHOR_PAIRS {
        return None;
    }

    let mut deltas = collect_anchor_deltas(&lyrics, &subs);
    if deltas.len() < MIN_ANCHOR_PAIRS {
        return None;
    }

    let median = median_i64(&mut deltas);
    let mut abs_devs: Vec<i64> = deltas.iter().map(|d| (d - median).abs()).collect();
    let mad = median_i64(&mut abs_devs);
    if mad > MAX_ANCHOR_MAD_MS || median.abs() > MAX_AUTO_OFFSET_MS {
        return None;
    }

    Some(OffsetAlignmentResult {
        offset_ms: Some(median),
        source: OffsetAlignmentSource::AnchorMedian,
        matched_anchors: deltas.len(),
        dispersion_ms: Some(mad),
    })
}

fn normalize_lyric_lines(lines: &[SynchronizedLyricLine]) -> Vec<NormalizedLine> {
    lines
        .iter()
        .filter_map(|line| {
            let key = compact_alnum(&line.text);
            (key.chars().count() >= 2).then_some(NormalizedLine {
                start_ms: line.start_ms,
                key,
            })
        })
        .collect()
}

fn normalize_subtitle_lines(lines: &[TimedTextEntry]) -> Vec<NormalizedLine> {
    lines
        .iter()
        .filter_map(|line| {
            let cleaned = clean_bilibili_subtitle_text(&line.text)?;
            let key = compact_alnum(&cleaned);
            (key.chars().count() >= 2).then_some(NormalizedLine {
                start_ms: line.start_ms,
                key,
            })
        })
        .collect()
}

fn collect_anchor_deltas(lyrics: &[NormalizedLine], subs: &[NormalizedLine]) -> Vec<i64> {
    let mut used_lyrics = vec![false; lyrics.len()];
    let mut used_subs = vec![false; subs.len()];
    // Pass 1: unique exact matches establish a reliable reference delta even for long intros.
    let mut deltas = collect_unique_exact_anchors(lyrics, subs, &mut used_lyrics, &mut used_subs);
    let ref_delta = (!deltas.is_empty()).then(|| {
        let mut copy = deltas.clone();
        median_i64(&mut copy)
    });
    // Pass 2: fuzzy/repeated lines pick the best unconsumed match, tie-breaking toward ref_delta.
    collect_fuzzy_anchors(
        lyrics,
        subs,
        ref_delta.unwrap_or(0),
        &mut used_lyrics,
        &mut used_subs,
        &mut deltas,
    );
    deltas
}

fn collect_unique_exact_anchors(
    lyrics: &[NormalizedLine],
    subs: &[NormalizedLine],
    used_lyrics: &mut [bool],
    used_subs: &mut [bool],
) -> Vec<i64> {
    let mut lyric_counts: HashMap<&str, usize> = HashMap::new();
    for l in lyrics {
        *lyric_counts.entry(l.key.as_str()).or_insert(0) += 1;
    }
    let mut sub_counts: HashMap<&str, usize> = HashMap::new();
    for s in subs {
        *sub_counts.entry(s.key.as_str()).or_insert(0) += 1;
    }
    let mut deltas = Vec::new();
    for (li, lyric) in lyrics.iter().enumerate() {
        if lyric_counts.get(lyric.key.as_str()).copied().unwrap_or(0) != 1 {
            continue;
        }
        if let Some(si) = subs.iter().position(|s| {
            sub_counts.get(s.key.as_str()).copied().unwrap_or(0) == 1
                && s.key == lyric.key
                && (s.start_ms - lyric.start_ms).abs() <= ANCHOR_MAX_DELTA_MS
        }) {
            used_lyrics[li] = true;
            used_subs[si] = true;
            deltas.push(subs[si].start_ms - lyric.start_ms);
        }
    }
    deltas
}

fn collect_fuzzy_anchors(
    lyrics: &[NormalizedLine],
    subs: &[NormalizedLine],
    target_delta: i64,
    used_lyrics: &mut [bool],
    used_subs: &mut [bool],
    deltas: &mut Vec<i64>,
) {
    for (li, lyric) in lyrics.iter().enumerate() {
        if used_lyrics[li] {
            continue;
        }
        let mut best: Option<(usize, f64, i64)> = None;
        for (si, sub) in subs.iter().enumerate() {
            if used_subs[si] {
                continue;
            }
            let delta = sub.start_ms - lyric.start_ms;
            if delta.abs() > ANCHOR_MAX_DELTA_MS {
                continue;
            }
            let sim = line_similarity(&lyric.key, &sub.key);
            if sim < ANCHOR_SIMILARITY_THRESHOLD {
                continue;
            }
            let dist = (delta - target_delta).abs();
            let better = match best {
                None => true,
                Some((_, best_sim, best_dist)) => {
                    sim > best_sim + 1e-4 || ((sim - best_sim).abs() <= 1e-4 && dist < best_dist)
                }
            };
            if better {
                best = Some((si, sim, dist));
            }
        }
        if let Some((si, _, _)) = best {
            used_subs[si] = true;
            deltas.push(subs[si].start_ms - lyric.start_ms);
        }
    }
}

fn line_similarity(a: &str, b: &str) -> f64 {
    if a == b {
        return 1.0;
    }
    let a_len = a.chars().count();
    let b_len = b.chars().count();
    let min_len = a_len.min(b_len);
    let max_len = a_len.max(b_len);
    if min_len >= 4 && (a.contains(b) || b.contains(a)) {
        let ratio = min_len as f64 / max_len.max(1) as f64;
        if ratio >= 0.6 {
            return 0.15 + 0.85 * ratio;
        }
    }
    bigram_dice(a, b)
}

fn bigram_dice(a: &str, b: &str) -> f64 {
    let a_chars: Vec<char> = a.chars().collect();
    let b_chars: Vec<char> = b.chars().collect();
    if a_chars.len() < 2 || b_chars.len() < 2 {
        return 0.0;
    }
    let mut counts: HashMap<(char, char), usize> = HashMap::new();
    for w in a_chars.windows(2) {
        *counts.entry((w[0], w[1])).or_insert(0) += 1;
    }
    let mut overlap = 0usize;
    for w in b_chars.windows(2) {
        if let Some(c) = counts.get_mut(&(w[0], w[1])) {
            if *c > 0 {
                *c -= 1;
                overlap += 1;
            }
        }
    }
    (2.0 * overlap as f64) / ((a_chars.len() - 1) + (b_chars.len() - 1)) as f64
}

fn median_i64(values: &mut [i64]) -> i64 {
    values.sort_unstable();
    let mid = values.len() / 2;
    if values.len() % 2 == 1 {
        values[mid]
    } else {
        (values[mid - 1] + values[mid]) / 2
    }
}

fn estimate_intro_offset(
    intro_ms: Option<i64>,
    video_duration_ms: Option<i64>,
    lyric_duration_ms: Option<i64>,
) -> Option<i64> {
    let intro = intro_ms?;
    if intro <= MIN_INTRO_OFFSET_MS || intro > MAX_AUTO_OFFSET_MS {
        return None;
    }
    match (video_duration_ms, lyric_duration_ms) {
        (Some(video), Some(lyric)) if video > 0 && lyric > 0 => {
            let dur_delta = video - lyric;
            if dur_delta < MIN_INTRO_OFFSET_MS {
                return None;
            }
            let est = intro.min(dur_delta);
            (est > MIN_INTRO_OFFSET_MS).then_some(est)
        }
        _ => Some(intro),
    }
}

pub fn clean_subtitle_entries(cues: &[BilibiliSubtitleCue]) -> Vec<TimedTextEntry> {
    cues.iter()
        .filter_map(|cue| {
            let text = clean_bilibili_subtitle_text(&cue.text)?;
            Some(TimedTextEntry {
                start_ms: cue.start_ms.max(0),
                text,
            })
        })
        .collect()
}

pub fn select_best_bilibili_subtitle(
    subtitles: &[BilibiliSubtitleTrack],
) -> Option<(&BilibiliSubtitleTrack, Vec<TimedTextEntry>)> {
    let mut best: Option<(u8, u8, &BilibiliSubtitleTrack, Vec<TimedTextEntry>)> = None;
    for track in subtitles {
        let cleaned = clean_subtitle_entries(&track.cues);
        if cleaned.is_empty() {
            continue;
        }
        let kind_rank = match track.kind {
            BilibiliSubtitleKind::Cc => 0u8,
            BilibiliSubtitleKind::Ai => 1u8,
        };
        let lang_rank = subtitle_lang_rank(&track.lan);
        let replace = match best {
            None => true,
            Some((bk, bl, _, _)) => (kind_rank, lang_rank) < (bk, bl),
        };
        if replace {
            best = Some((kind_rank, lang_rank, track, cleaned));
        }
    }
    best.map(|(_, _, track, cleaned)| (track, cleaned))
}

pub fn build_bilibili_song_metadata(
    ctx: &BilibiliLyricsContext,
    extracted: &BilibiliExtractedMeta,
) -> LyricsSongMetadata {
    let artist_name = extracted.artist.clone().unwrap_or_default();
    let artists = extracted
        .artist
        .iter()
        .map(|name| LyricsArtistRef { name: name.clone() })
        .collect();
    LyricsSongMetadata {
        album: None,
        album_artist_name: String::new(),
        artist_name,
        artists,
        duration: ctx.duration_ms.unwrap_or(0) as f64,
        name: extracted.title.clone(),
    }
}

pub fn build_bilibili_subtitle_result(
    ctx: &BilibiliLyricsContext,
    extracted: &BilibiliExtractedMeta,
    track: &BilibiliSubtitleTrack,
    cleaned: Vec<TimedTextEntry>,
) -> Option<ProviderLyricsResult> {
    if cleaned.is_empty() {
        return None;
    }
    let (kind_tag, format, confidence) = match track.kind {
        BilibiliSubtitleKind::Cc => ("cc", "bili_cc", 0.75),
        BilibiliSubtitleKind::Ai => ("ai", "bili_ai", 0.55),
    };
    let lines: Vec<SynchronizedLyricLine> = cleaned
        .into_iter()
        .map(|entry| SynchronizedLyricLine {
            cue_lines: None,
            start_ms: entry.start_ms,
            text: entry.text,
        })
        .collect();
    let artist = extracted
        .artist
        .clone()
        .or_else(|| ctx.up_author.clone())
        .unwrap_or_default();
    Some(ProviderLyricsResult {
        lyrics: FullLyricsMetadata {
            artist,
            lyrics: LyricsResponse::Synced(lines),
            match_confidence: Some(confidence),
            name: extracted.title.clone(),
            offset_ms: None,
            remote: true,
            remote_id: Some(format!(
                "bili:{}:{}:{}:{}",
                ctx.bvid, ctx.cid, kind_tag, track.lan
            )),
            source: LyricSource::Bilibili,
            source_format: Some(format.to_string()),
            timing_granularity: Some("line".to_string()),
        },
        romanization: None,
        translation: None,
    })
}

pub fn resolve_bilibili_cascade_outcome(
    params: &BilibiliLyricsParams,
    extracted: BilibiliExtractedMeta,
    lyric_duration_ms: Option<i64>,
    mut platform_result: RemoteLyricsAutoResult,
) -> BilibiliLyricsResolution {
    let best_sub = select_best_bilibili_subtitle(&params.subtitles);

    if let Some(ref mut res) = platform_result.result {
        if res.lyrics.source == LyricSource::Bilibili {
            let alignment = manual_or_none_alignment(params.manual_offset_ms);
            res.lyrics.offset_ms = alignment.offset_ms;
            return BilibiliLyricsResolution {
                auto_offset_ms: None,
                alignment,
                extracted,
                result: platform_result,
            };
        }
        let lyric_lines: &[SynchronizedLyricLine] = match &res.lyrics.lyrics {
            LyricsResponse::Synced(lines) => lines.as_slice(),
            LyricsResponse::Unsynced(_) => &[],
        };
        let sub_slice: &[TimedTextEntry] = best_sub.as_ref().map_or(&[], |(_, c)| c.as_slice());
        let auto_alignment = align_bilibili_offset(&AlignmentInput {
            lyric_lines,
            subtitle_lines: sub_slice,
            intro_ms: params.intro_ms,
            video_duration_ms: params.context.duration_ms.map(|d| d as i64),
            lyric_duration_ms,
            manual_offset_ms: None,
        });
        let auto_offset_ms = auto_alignment.offset_ms;
        let alignment = if let Some(manual) = params.manual_offset_ms {
            OffsetAlignmentResult {
                offset_ms: Some(manual),
                source: OffsetAlignmentSource::Manual,
                matched_anchors: auto_alignment.matched_anchors,
                dispersion_ms: auto_alignment.dispersion_ms,
            }
        } else {
            auto_alignment
        };
        if alignment.offset_ms.is_some() {
            res.lyrics.offset_ms = alignment.offset_ms;
        }
        return BilibiliLyricsResolution {
            auto_offset_ms,
            alignment,
            extracted,
            result: platform_result,
        };
    }

    if let Some((track, cleaned)) = best_sub {
        if let Some(mut sub_result) =
            build_bilibili_subtitle_result(&params.context, &extracted, track, cleaned)
        {
            let alignment = manual_or_none_alignment(params.manual_offset_ms);
            sub_result.lyrics.offset_ms = alignment.offset_ms;
            return BilibiliLyricsResolution {
                auto_offset_ms: None,
                alignment,
                extracted,
                result: RemoteLyricsAutoResult {
                    fallbacks: Vec::new(),
                    result: Some(sub_result),
                },
            };
        }
    }

    BilibiliLyricsResolution {
        auto_offset_ms: None,
        alignment: manual_or_none_alignment(params.manual_offset_ms),
        extracted,
        result: RemoteLyricsAutoResult {
            fallbacks: Vec::new(),
            result: None,
        },
    }
}

fn manual_or_none_alignment(manual_offset_ms: Option<i64>) -> OffsetAlignmentResult {
    match manual_offset_ms {
        Some(manual) => OffsetAlignmentResult {
            offset_ms: Some(manual),
            source: OffsetAlignmentSource::Manual,
            matched_anchors: 0,
            dispersion_ms: None,
        },
        None => OffsetAlignmentResult {
            offset_ms: None,
            source: OffsetAlignmentSource::None,
            matched_anchors: 0,
            dispersion_ms: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lyrics::matching_parse::BilibiliMetaSource;

    fn l_line(start_ms: i64, text: &str) -> SynchronizedLyricLine {
        SynchronizedLyricLine {
            cue_lines: None,
            start_ms,
            text: text.to_string(),
        }
    }

    fn s_entry(start_ms: i64, text: &str) -> TimedTextEntry {
        TimedTextEntry {
            start_ms,
            text: text.to_string(),
        }
    }

    fn cue(start_ms: i64, end_ms: i64, text: &str) -> BilibiliSubtitleCue {
        BilibiliSubtitleCue {
            start_ms,
            end_ms,
            text: text.to_string(),
        }
    }

    fn mock_platform_result(lines: Vec<SynchronizedLyricLine>) -> RemoteLyricsAutoResult {
        RemoteLyricsAutoResult {
            fallbacks: Vec::new(),
            result: Some(ProviderLyricsResult {
                lyrics: FullLyricsMetadata {
                    artist: "周杰伦".into(),
                    lyrics: LyricsResponse::Synced(lines),
                    match_confidence: Some(0.95),
                    name: "晴天".into(),
                    offset_ms: None,
                    remote: true,
                    remote_id: Some("186016".into()),
                    source: LyricSource::NetEase,
                    source_format: Some("lrc".into()),
                    timing_granularity: Some("line".into()),
                },
                romanization: None,
                translation: None,
            }),
        }
    }

    fn sample_ctx() -> BilibiliLyricsContext {
        BilibiliLyricsContext {
            bvid: "BV1xx411c7mD".into(),
            cid: 123456,
            bgm_info: None,
            part_title: None,
            description: None,
            raw_title: "晴天".into(),
            up_author: Some("某UP主".into()),
            duration_ms: Some(275_000),
        }
    }

    fn sample_meta() -> BilibiliExtractedMeta {
        BilibiliExtractedMeta {
            title: "晴天".into(),
            artist: Some("周杰伦".into()),
            up_author_hint: Some("某UP主".into()),
            source_field: BilibiliMetaSource::BgmInfo,
        }
    }

    #[test]
    fn anchor_median_resists_outliers_and_intro_speech() {
        let lyrics = vec![
            l_line(10_000, "故事的小黄花"),
            l_line(14_000, "从出生那年就飘着"),
            l_line(18_000, "童年的荡秋千"),
            l_line(22_000, "随记忆一直晃到现在"),
            l_line(26_000, "Re So So Si Do Si La"),
        ];
        // +8000ms intro shift, plus intro speech noise, plus one huge outlier typo shift (+25000ms)
        let subs = vec![
            s_entry(1_000, "大家好我是UP主今天带来晴天"),
            s_entry(3_000, "[音乐]"),
            s_entry(18_050, "故事的小黄花"),
            s_entry(21_950, "从出生那年就飘着"),
            s_entry(26_000, "童年的荡秋千"),
            s_entry(30_100, "随记忆一直晃到现在"),
            s_entry(51_000, "Re So So Si Do Si La"),
        ];
        let res = align_bilibili_offset(&AlignmentInput {
            lyric_lines: &lyrics,
            subtitle_lines: &subs,
            ..Default::default()
        });
        assert_eq!(res.source, OffsetAlignmentSource::AnchorMedian);
        assert_eq!(res.offset_ms, Some(8_050));
        assert!(res.matched_anchors >= 4);
        assert!(res.dispersion_ms.unwrap() <= 200);
    }

    #[test]
    fn anchor_rejects_insufficient_or_noisy_pairs() {
        let lyrics = vec![
            l_line(10_000, "故事的小黄花"),
            l_line(14_000, "从出生那年就飘着"),
            l_line(18_000, "童年的荡秋千"),
            l_line(22_000, "随记忆一直晃到现在"),
        ];
        let too_few = vec![
            s_entry(15_000, "故事的小黄花"),
            s_entry(19_000, "从出生那年就飘着"),
        ];
        let res_few = align_bilibili_offset(&AlignmentInput {
            lyric_lines: &lyrics,
            subtitle_lines: &too_few,
            ..Default::default()
        });
        assert_eq!(res_few.source, OffsetAlignmentSource::None);
        assert_eq!(res_few.offset_ms, None);

        let noisy = vec![
            s_entry(11_000, "故事的小黄花"),
            s_entry(19_000, "从出生那年就飘着"),
            s_entry(30_000, "童年的荡秋千"),
            s_entry(45_000, "随记忆一直晃到现在"),
        ];
        let res_noisy = align_bilibili_offset(&AlignmentInput {
            lyric_lines: &lyrics,
            subtitle_lines: &noisy,
            ..Default::default()
        });
        assert_eq!(res_noisy.source, OffsetAlignmentSource::None);
        assert_eq!(res_noisy.offset_ms, None);
    }

    #[test]
    fn anchor_handles_repeated_chorus_without_cross_pairing() {
        let lyrics = vec![
            l_line(10_000, "刮风这天我试过握着你手"),
            l_line(40_000, "刮风这天我试过握着你手"),
            l_line(50_000, "但偏偏雨渐渐大到我看你不见"),
            l_line(90_000, "还要多久我才能在你身边"),
        ];
        let subs = vec![
            s_entry(16_000, "刮风这天我试过握着你手"),
            s_entry(46_100, "刮风这天我试过握着你手"),
            s_entry(55_900, "但偏偏雨渐渐大到我看你不见"),
            s_entry(96_050, "还要多久我才能在你身边"),
        ];
        let res = align_bilibili_offset(&AlignmentInput {
            lyric_lines: &lyrics,
            subtitle_lines: &subs,
            ..Default::default()
        });
        assert_eq!(res.source, OffsetAlignmentSource::AnchorMedian);
        let offset = res.offset_ms.unwrap();
        assert!((offset - 6_000).abs() <= 150);
    }

    #[test]
    fn intro_fallback_respects_thresholds_and_duration_guard() {
        let ok = align_bilibili_offset(&AlignmentInput {
            intro_ms: Some(8_000),
            video_duration_ms: Some(210_000),
            lyric_duration_ms: Some(200_000),
            ..Default::default()
        });
        assert_eq!(ok.source, OffsetAlignmentSource::IntroFallback);
        assert_eq!(ok.offset_ms, Some(8_000));

        // Capped by duration delta when outro was trimmed
        let capped = align_bilibili_offset(&AlignmentInput {
            intro_ms: Some(8_000),
            video_duration_ms: Some(205_000),
            lyric_duration_ms: Some(200_000),
            ..Default::default()
        });
        assert_eq!(capped.source, OffsetAlignmentSource::IntroFallback);
        assert_eq!(capped.offset_ms, Some(5_000));

        // Too small to matter
        let tiny = align_bilibili_offset(&AlignmentInput {
            intro_ms: Some(800),
            video_duration_ms: Some(201_000),
            lyric_duration_ms: Some(200_000),
            ..Default::default()
        });
        assert_eq!(tiny.source, OffsetAlignmentSource::None);

        // Video shorter than song -> do not shift forward
        let shorter = align_bilibili_offset(&AlignmentInput {
            intro_ms: Some(8_000),
            video_duration_ms: Some(180_000),
            lyric_duration_ms: Some(200_000),
            ..Default::default()
        });
        assert_eq!(shorter.source, OffsetAlignmentSource::None);

        // Out of safe bounds
        let huge = align_bilibili_offset(&AlignmentInput {
            intro_ms: Some(180_000),
            video_duration_ms: Some(380_000),
            lyric_duration_ms: Some(200_000),
            ..Default::default()
        });
        assert_eq!(huge.source, OffsetAlignmentSource::None);
    }

    #[test]
    fn manual_offset_always_overrides_auto_alignment() {
        let lyrics = vec![
            l_line(10_000, "故事的小黄花"),
            l_line(14_000, "从出生那年就飘着"),
            l_line(18_000, "童年的荡秋千"),
        ];
        let subs = vec![
            s_entry(18_000, "故事的小黄花"),
            s_entry(22_000, "从出生那年就飘着"),
            s_entry(26_000, "童年的荡秋千"),
        ];
        let direct = align_bilibili_offset(&AlignmentInput {
            lyric_lines: &lyrics,
            subtitle_lines: &subs,
            intro_ms: Some(9_000),
            manual_offset_ms: Some(-2_500),
            ..Default::default()
        });
        assert_eq!(direct.source, OffsetAlignmentSource::Manual);
        assert_eq!(direct.offset_ms, Some(-2_500));

        // In full cascade, auto_offset_ms is preserved separately while result.offset_ms uses manual
        let params = BilibiliLyricsParams {
            context: sample_ctx(),
            subtitles: vec![BilibiliSubtitleTrack {
                kind: BilibiliSubtitleKind::Cc,
                lan: "zh-CN".into(),
                lan_doc: "中文".into(),
                cues: vec![
                    cue(18_000, 20_000, "故事的小黄花"),
                    cue(22_000, 24_000, "从出生那年就飘着"),
                    cue(26_000, 28_000, "童年的荡秋千"),
                ],
            }],
            intro_ms: None,
            manual_offset_ms: Some(-2_500),
        };
        let resolved = resolve_bilibili_cascade_outcome(
            &params,
            sample_meta(),
            Some(269_000),
            mock_platform_result(lyrics),
        );
        assert_eq!(resolved.auto_offset_ms, Some(8_000));
        assert_eq!(resolved.alignment.source, OffsetAlignmentSource::Manual);
        assert_eq!(
            resolved.result.result.as_ref().unwrap().lyrics.offset_ms,
            Some(-2_500)
        );
    }

    #[test]
    fn cascade_prioritizes_platform_then_cc_then_ai_and_skips_missing() {
        let cc_track = BilibiliSubtitleTrack {
            kind: BilibiliSubtitleKind::Cc,
            lan: "zh-CN".into(),
            lan_doc: "中文".into(),
            cues: vec![cue(0, 2_000, "[音乐]"), cue(5_000, 8_000, "人工字幕第一句")],
        };
        let ai_track = BilibiliSubtitleTrack {
            kind: BilibiliSubtitleKind::Ai,
            lan: "ai-zh".into(),
            lan_doc: "中文（自动生成）".into(),
            cues: vec![cue(5_000, 8_000, "AI字幕第一句")],
        };

        // 1. Platform match wins over CC and AI
        let with_platform = resolve_bilibili_cascade_outcome(
            &BilibiliLyricsParams {
                context: sample_ctx(),
                subtitles: vec![ai_track.clone(), cc_track.clone()],
                intro_ms: None,
                manual_offset_ms: None,
            },
            sample_meta(),
            Some(269_000),
            mock_platform_result(vec![l_line(5_000, "平台歌词第一句")]),
        );
        assert_eq!(
            with_platform.result.result.as_ref().unwrap().lyrics.source,
            LyricSource::NetEase
        );

        // 2. CC wins over AI when platform misses, and noise lines are stripped
        let empty_platform = RemoteLyricsAutoResult {
            fallbacks: Vec::new(),
            result: None,
        };
        let with_cc = resolve_bilibili_cascade_outcome(
            &BilibiliLyricsParams {
                context: sample_ctx(),
                subtitles: vec![ai_track.clone(), cc_track],
                intro_ms: None,
                manual_offset_ms: None,
            },
            sample_meta(),
            None,
            empty_platform.clone(),
        );
        let cc_res = with_cc.result.result.as_ref().unwrap();
        assert_eq!(cc_res.lyrics.source, LyricSource::Bilibili);
        assert_eq!(cc_res.lyrics.source_format.as_deref(), Some("bili_cc"));
        match &cc_res.lyrics.lyrics {
            LyricsResponse::Synced(lines) => {
                assert_eq!(lines.len(), 1);
                assert_eq!(lines[0].text, "人工字幕第一句");
            }
            LyricsResponse::Unsynced(_) => panic!("expected synced"),
        }

        // 3. AI fallback when only AI is available
        let with_ai = resolve_bilibili_cascade_outcome(
            &BilibiliLyricsParams {
                context: sample_ctx(),
                subtitles: vec![ai_track],
                intro_ms: None,
                manual_offset_ms: None,
            },
            sample_meta(),
            None,
            empty_platform.clone(),
        );
        let ai_res = with_ai.result.result.as_ref().unwrap();
        assert_eq!(ai_res.lyrics.source, LyricSource::Bilibili);
        assert_eq!(ai_res.lyrics.source_format.as_deref(), Some("bili_ai"));

        // 4. Silently returns None when neither platform nor subtitles exist
        let none_res = resolve_bilibili_cascade_outcome(
            &BilibiliLyricsParams {
                context: sample_ctx(),
                subtitles: Vec::new(),
                intro_ms: None,
                manual_offset_ms: None,
            },
            sample_meta(),
            None,
            empty_platform,
        );
        assert!(none_res.result.result.is_none());
    }
}

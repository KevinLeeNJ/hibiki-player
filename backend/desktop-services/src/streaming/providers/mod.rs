pub mod bilibili;
pub mod bilibili_auth;
pub mod external;
mod helpers;
pub mod kugou;
pub mod kuwo;
pub mod migu;
pub mod netease;
pub mod qq;

pub(in crate::streaming) use helpers::{
    album_query_keyword, backfill_album_tracks, build_album_from_meta_or_tracks, date_year_field,
    empty_album, extract_named_list, filter_tracks_by_album, filter_tracks_by_artist,
    finalize_album_stats, id_field, meta_to_artist_detail, parse_mmss_duration_ms,
    push_unique_aliases, quality_flac, quality_hires, quality_mp3, safe_name_hint, send_json,
    send_json_opt, split_simple_artists, str_field, str_field_decoded, track_and_album_to_enriched,
    u32_field, u64_field,
};

use std::time::Duration;

pub const SEARCH_TIMEOUT: Duration = Duration::from_secs(6);
pub const ENRICH_TIMEOUT: Duration = Duration::from_secs(5);
pub const MIN_ENRICH_SIMILARITY: f32 = 0.72;
pub const DESKTOP_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const PLACEHOLDER_IMAGE_MARKERS: &[&str] = &[
    "5639395138885805",
    "6y-uleoritedbvrolv0q8a==",
    "18686200114669622",
    "vnziscyynlg7atliz2ypkw==",
    "2a96cbd8b46e442fc41c2b86b821562f",
    "default_avatar",
];

pub fn is_placeholder_image_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    PLACEHOLDER_IMAGE_MARKERS.iter().any(|m| lower.contains(m))
}

pub fn pick_best_match<'a, T>(
    items: &'a [T],
    target: &str,
    mut name_of: impl FnMut(&T) -> Option<&str>,
) -> Option<&'a T> {
    pick_best_match_multi(
        items,
        target,
        |item| name_of(item).into_iter().collect(),
        |_| false,
    )
}

pub fn pick_best_match_multi<'a, T>(
    items: &'a [T],
    target: &str,
    mut names_of: impl FnMut(&T) -> Vec<&str>,
    mut prefer_flag: impl FnMut(&T) -> bool,
) -> Option<&'a T> {
    pick_best_match_ranked(
        items,
        target,
        |item| names_of(item),
        |item| (prefer_flag(item), 0u64),
    )
}

pub fn pick_best_match_ranked<'a, T>(
    items: &'a [T],
    target: &str,
    mut names_of: impl FnMut(&T) -> Vec<&str>,
    mut rank_of: impl FnMut(&T) -> (bool, u64),
) -> Option<&'a T> {
    use crate::streaming::clean::similarity_score;
    let mut best: Option<(f32, (bool, u64), &'a T)> = None;
    for item in items {
        let max_score = names_of(item)
            .into_iter()
            .map(|candidate| similarity_score(target, candidate))
            .fold(0.0f32, f32::max);
        if max_score < MIN_ENRICH_SIMILARITY {
            continue;
        }
        let rank = rank_of(item);
        let replace = match best {
            None => true,
            Some((best_score, best_rank, _)) => {
                if max_score > best_score + 1e-4 {
                    true
                } else if (max_score - best_score).abs() <= 1e-4 {
                    rank > best_rank
                } else {
                    false
                }
            }
        };
        if replace {
            best = Some((max_score, rank, item));
        }
    }
    best.map(|(_, _, item)| item)
}

pub fn is_bare_numeric_id(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.len() >= 4 && trimmed.chars().all(|c| c.is_ascii_digit())
}

pub fn split_artist_names(raw: &str) -> Vec<String> {
    let normalized = raw
        .replace(";;", ";")
        .replace('·', ";")
        .replace(" / ", ";")
        .replace(" & ", ";")
        .replace(" feat. ", ";")
        .replace(" Feat. ", ";")
        .replace(" ft. ", ";");
    let mut out = Vec::new();
    for part in normalized.split([';', '；', '、', ',', '，']) {
        let trimmed = part.trim();
        if !trimmed.is_empty() && !out.iter().any(|x: &String| x.eq_ignore_ascii_case(trimmed)) {
            out.push(trimmed.to_string());
        }
    }
    out
}

#[derive(Clone, Debug, Default)]
pub struct ProviderArtistDetail {
    pub artist: Option<crate::streaming::model::StreamingArtist>,
    pub description: Option<String>,
    pub genres: Vec<String>,
    pub album_count: Option<u32>,
    pub song_count: Option<u32>,
    pub hot_songs: Vec<crate::streaming::model::StreamingTrack>,
    pub albums: Vec<crate::streaming::model::StreamingAlbum>,
}

pub fn extract_year(raw: &str) -> Option<i32> {
    let trimmed = raw.trim();
    if trimmed.len() >= 4 {
        let year: i32 = trimmed[..4].parse().ok()?;
        if (1900..=2100).contains(&year) {
            return Some(year);
        }
    }
    None
}

pub fn millis_to_year_date(ms: i64) -> (Option<i32>, Option<String>) {
    if ms <= 0 {
        return (None, None);
    }
    let secs = ms / 1000;
    let days = secs.div_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    if !(1900..=2100).contains(&y) {
        return (None, None);
    }
    (Some(y as i32), Some(format!("{y:04}-{m:02}-{d:02}")))
}

// Howard Hinnant's civil-from-days algorithm (UTC, no extra chrono crate needed).
fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (y + i64::from(m <= 2), m as u32, d as u32)
}

pub(super) async fn search_best_song_match<F, Fut>(
    hint: &crate::streaming::model::SongAnchorHint,
    mut search: F,
) -> Option<crate::streaming::model::StreamingTrack>
where
    F: FnMut(String, u32) -> Fut,
    Fut: std::future::Future<Output = Option<Vec<crate::streaming::model::StreamingTrack>>>,
{
    use crate::streaming::song_match::{
        first_artist_hint, pick_best_song_candidate, strip_song_title_noise,
    };
    let clean = strip_song_title_noise(&hint.title);
    if clean.is_empty() {
        return None;
    }
    if let Some(a) = first_artist_hint(hint.artist.as_deref()) {
        if let Some(items) = search(format!("{clean} {a}"), 8).await {
            if let Some(picked) = pick_best_song_candidate(hint, &items) {
                return Some(picked.clone());
            }
        }
    }
    let items = search(clean, 10).await?;
    pick_best_song_candidate(hint, &items).cloned()
}

pub(super) fn track_to_enriched_meta(
    platform_code: &str,
    track: crate::streaming::model::StreamingTrack,
) -> crate::streaming::model::EnrichedMetadata {
    let mut meta = crate::streaming::model::EnrichedMetadata {
        image_url: track.cover_url,
        year: track.year,
        release_date: track.release_date,
        track_number: track.track_number,
        artists: track.artists,
        album_name: track.album,
        genres: track.genres,
        description: track.description,
        ..Default::default()
    };
    meta.platform_ids.insert(platform_code.into(), track.id);
    meta
}

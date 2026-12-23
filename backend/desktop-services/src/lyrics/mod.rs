pub mod cache;
pub mod crypto;
pub mod matching;
pub mod matching_parse;
pub mod model;
pub mod parsers;
pub mod providers;

use crate::lyrics::cache::{
    merge_sources, metadata_fingerprint, unsearched_sources, LyricsCache, LyricsCacheRecord,
};
use crate::lyrics::matching::{
    extract_core_title, extract_primary_artist_display, extract_title_variants, is_plausible_match,
    is_plausible_title_only_match, order_search_results, select_word_level_candidates,
    select_word_level_fallbacks,
};
use crate::lyrics::matching_parse::compact_alnum;
use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricGetQuery, LyricSearchQuery, LyricSource,
    LyricsFetchOptions, LyricsSongMetadata, ProviderLyricsResult, RemoteLyricsAutoResult,
};
use futures_util::future::join_all;
use music_local_store::{Scope, Store};
use parking_lot::Mutex;
use reqwest::redirect::Policy;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

const MATCH_THRESHOLD: f64 = 0.55;
const MAX_CASCADE_FAILURES: u32 = 3;

#[derive(Clone)]
pub struct LyricsService {
    client: reqwest::Client,
    cache: LyricsCache,
}

impl LyricsService {
    pub fn new(store: Arc<Mutex<Option<Store>>>) -> Self {
        let client = reqwest::Client::builder()
            .redirect(Policy::limited(3))
            .timeout(Duration::from_secs(10))
            .build()
            .expect("lyrics reqwest client");
        Self {
            client,
            cache: LyricsCache::new(store),
        }
    }

    pub fn clear_cache(&self) {
        self.cache.clear_all();
    }

    pub async fn get_remote_lyrics(
        &self,
        song: &LyricsSongMetadata,
        options: &LyricsFetchOptions,
        scope: &Scope,
    ) -> RemoteLyricsAutoResult {
        let fingerprint = metadata_fingerprint(song);
        if let Some(cached) = self.cache.read(scope, &fingerprint) {
            let is_word = cached
                .result
                .as_ref()
                .and_then(|r| r.lyrics.timing_granularity.as_deref())
                == Some("word");
            let new_sources = unsearched_sources(&cached.sources, &options.sources);

            if cached.result.is_none() && !new_sources.is_empty() {
                // fall through
            } else if !is_word && !new_sources.is_empty() {
                let params = build_search_params(song);
                let (_, ranked) = self
                    .tiered_search_and_rank(&params, &new_sources, options.ignore_title_translation)
                    .await;
                let mut excluded = cached.sources.clone();
                if let Some(existing) = cached.result.as_ref() {
                    if !excluded.contains(&existing.lyrics.source) {
                        excluded.push(existing.lyrics.source);
                    }
                }
                let new_fallbacks =
                    select_word_level_candidates(&excluded, MATCH_THRESHOLD, &ranked);
                let gave_up = cached.cascade_failures > MAX_CASCADE_FAILURES;
                let mut combined_fallbacks = new_fallbacks;
                if !gave_up {
                    for fb in &cached.fallbacks {
                        if !combined_fallbacks.iter().any(|c| c.source == fb.source) {
                            combined_fallbacks.push(fb.clone());
                        }
                    }
                }
                let merged_sources = merge_sources(&cached.sources, &new_sources);
                let result = self
                    .ensure_requested_overlays(scope, &cached, options, &fingerprint)
                    .await;
                if let Some(ref resolved) = result {
                    self.cache.write_with_sources(
                        scope,
                        resolved,
                        &combined_fallbacks,
                        options,
                        &merged_sources,
                        &fingerprint,
                    );
                }
                return RemoteLyricsAutoResult {
                    fallbacks: combined_fallbacks,
                    result,
                };
            } else {
                let gave_up = cached.cascade_failures > MAX_CASCADE_FAILURES;
                let fallbacks = if !is_word && !gave_up {
                    cached.fallbacks.clone()
                } else {
                    Vec::new()
                };
                let result = self
                    .ensure_requested_overlays(scope, &cached, options, &fingerprint)
                    .await;
                return RemoteLyricsAutoResult { fallbacks, result };
            }
        }

        let params = build_search_params(song);
        let (had_success, ranked) = self
            .tiered_search_and_rank(&params, &options.sources, options.ignore_title_translation)
            .await;

        let Some(best_match) = ranked.first().cloned() else {
            if had_success {
                self.cache
                    .write_negative(scope, &options.sources, &fingerprint);
            }
            return RemoteLyricsAutoResult {
                fallbacks: Vec::new(),
                result: None,
            };
        };

        if let Some(result) = self.fetch_best_match(&best_match, options).await {
            let fallbacks = if result.lyrics.timing_granularity.as_deref() == Some("word") {
                Vec::new()
            } else {
                select_word_level_fallbacks(&best_match, MATCH_THRESHOLD, &ranked)
            };
            self.cache
                .write(scope, &result, &fallbacks, options, &fingerprint);
            return RemoteLyricsAutoResult {
                fallbacks,
                result: Some(result),
            };
        }
        RemoteLyricsAutoResult {
            fallbacks: Vec::new(),
            result: None,
        }
    }

    pub async fn cascade_word_level_lyrics(
        &self,
        fallbacks: &[InternetProviderLyricSearchResponse],
        options: &LyricsFetchOptions,
        scope: &Scope,
        song: &LyricsSongMetadata,
    ) -> Option<ProviderLyricsResult> {
        let params = build_search_params(song);
        let fingerprint = metadata_fingerprint(song);
        for candidate in fallbacks {
            if !is_plausible_match(candidate, &params)
                && !is_plausible_title_only_match(candidate, &params)
            {
                continue;
            }
            if let Some(result) = self.fetch_best_match(candidate, options).await {
                if result.lyrics.timing_granularity.as_deref() == Some("word") {
                    self.cache.write(scope, &result, &[], options, &fingerprint);
                    return Some(result);
                }
            }
        }
        self.cache.record_cascade_failure(scope);
        None
    }

    pub async fn search_remote_lyrics(
        &self,
        params: &LyricSearchQuery,
        sources: &[LyricSource],
    ) -> HashMap<LyricSource, Vec<InternetProviderLyricSearchResponse>> {
        let mut grouped: HashMap<LyricSource, Vec<InternetProviderLyricSearchResponse>> =
            LyricSource::ALL
                .into_iter()
                .map(|s| (s, Vec::new()))
                .collect();
        let (_, items) = self.search_all_sources(params, sources).await;
        let ranked = order_search_results(params, &items);
        let mut seen = HashSet::new();
        for item in ranked {
            seen.insert((item.source, item.id.clone()));
            grouped.entry(item.source).or_default().push(item);
        }
        for item in items {
            if seen.insert((item.source, item.id.clone())) {
                grouped.entry(item.source).or_default().push(item);
            }
        }
        grouped
    }

    pub async fn get_remote_lyrics_by_id(
        &self,
        query: &LyricGetQuery,
        options: &LyricsFetchOptions,
    ) -> Option<ProviderLyricsResult> {
        if let Some(cached) =
            self.cache
                .read_by_remote_id(query.remote_source, &query.remote_song_id, options)
        {
            return Some(cached);
        }
        let fetched = match query.remote_source {
            LyricSource::Genius => {
                providers::genius::fetch(&self.client, &query.remote_song_id).await
            }
            LyricSource::Kugou => {
                providers::kugou::fetch(&self.client, &query.remote_song_id, options).await
            }
            LyricSource::LrcLib => {
                providers::lrclib::fetch(&self.client, &query.remote_song_id).await
            }
            LyricSource::NetEase => {
                providers::netease::fetch(&self.client, &query.remote_song_id, options).await
            }
            LyricSource::QqMusic => {
                providers::qq::fetch(&self.client, &query.remote_song_id, options).await
            }
            LyricSource::SimpMusic => {
                providers::simpmusic::fetch(&self.client, &query.remote_song_id).await
            }
        };
        if let Some(ref result) = fetched {
            self.cache.write_by_remote_id(
                query.remote_source,
                &query.remote_song_id,
                options,
                result,
            );
        }
        fetched
    }

    async fn search_one(
        &self,
        source: LyricSource,
        params: &LyricSearchQuery,
    ) -> Option<Vec<InternetProviderLyricSearchResponse>> {
        match source {
            LyricSource::Genius => providers::genius::search(&self.client, params).await,
            LyricSource::Kugou => providers::kugou::search(&self.client, params).await,
            LyricSource::LrcLib => providers::lrclib::search(&self.client, params).await,
            LyricSource::NetEase => providers::netease::search(&self.client, params).await,
            LyricSource::QqMusic => providers::qq::search(&self.client, params).await,
            LyricSource::SimpMusic => providers::simpmusic::search(&self.client, params).await,
        }
    }

    async fn search_all_sources(
        &self,
        params: &LyricSearchQuery,
        sources: &[LyricSource],
    ) -> (bool, Vec<InternetProviderLyricSearchResponse>) {
        let futs = sources.iter().map(|&src| self.search_one(src, params));
        let settled = join_all(futs).await;
        let mut all = Vec::new();
        let mut had_success = false;
        for items in settled.into_iter().flatten() {
            had_success = true;
            all.extend(items);
        }
        (had_success, all)
    }

    async fn tiered_search_and_rank(
        &self,
        base_params: &LyricSearchQuery,
        sources: &[LyricSource],
        enable_fallback: bool,
    ) -> (bool, Vec<InternetProviderLyricSearchResponse>) {
        let mut pool: HashMap<(LyricSource, String), InternetProviderLyricSearchResponse> =
            HashMap::new();
        let mut executed_queries: HashSet<(String, String)> = HashSet::new();

        let record_query = |seen: &mut HashSet<(String, String)>, p: &LyricSearchQuery| {
            let key = (
                p.artist.as_deref().map(compact_alnum).unwrap_or_default(),
                p.name.as_deref().map(compact_alnum).unwrap_or_default(),
            );
            seen.insert(key)
        };
        let merge_pool =
            |pool: &mut HashMap<(LyricSource, String), InternetProviderLyricSearchResponse>,
             items: Vec<InternetProviderLyricSearchResponse>| {
                for item in items {
                    pool.entry((item.source, item.id.clone())).or_insert(item);
                }
            };

        // Pass 1: full artists + original title
        record_query(&mut executed_queries, base_params);
        let (mut had_success, pass1) = self.search_all_sources(base_params, sources).await;
        merge_pool(&mut pool, pass1);
        let snapshot: Vec<_> = pool.values().cloned().collect();
        let ranked = order_search_results(base_params, &snapshot);
        if is_acceptable_match(base_params, ranked.first()) || !enable_fallback {
            return (
                had_success,
                if is_acceptable_match(base_params, ranked.first()) {
                    ranked
                } else {
                    Vec::new()
                },
            );
        }

        // Pass 2: primary artist + core/translated title variants
        let orig_name = base_params.name.as_deref().unwrap_or("");
        let primary_artist = base_params
            .artist
            .as_deref()
            .and_then(extract_primary_artist_display);
        let core_title = extract_core_title(orig_name);
        let mut pass2_queries = Vec::new();
        if !core_title.is_empty() {
            pass2_queries.push(LyricSearchQuery {
                album: base_params.album.clone(),
                artist: primary_artist.clone(),
                duration: base_params.duration,
                name: Some(core_title.clone()),
            });
        }
        for variant in extract_title_variants(orig_name) {
            if compact_alnum(&variant) != compact_alnum(orig_name)
                && compact_alnum(&variant) != compact_alnum(&core_title)
            {
                pass2_queries.push(LyricSearchQuery {
                    album: base_params.album.clone(),
                    artist: primary_artist.clone(),
                    duration: base_params.duration,
                    name: Some(variant),
                });
            }
        }
        for q in pass2_queries {
            if !record_query(&mut executed_queries, &q) {
                continue;
            }
            let (ok, items) = self.search_all_sources(&q, sources).await;
            had_success |= ok;
            merge_pool(&mut pool, items);
        }
        let snapshot: Vec<_> = pool.values().cloned().collect();
        let ranked = order_search_results(base_params, &snapshot);
        if is_acceptable_match(base_params, ranked.first()) {
            return (had_success, ranked);
        }

        // Pass 3: title-only fallback gated by strict duration (<= 3s) and version check
        if base_params.duration.is_some_and(|d| d > 0.0) && !core_title.is_empty() {
            let mut title_queries = vec![LyricSearchQuery {
                album: base_params.album.clone(),
                artist: None,
                duration: base_params.duration,
                name: Some(core_title.clone()),
            }];
            for variant in extract_title_variants(orig_name) {
                if compact_alnum(&variant) != compact_alnum(&core_title)
                    && compact_alnum(&variant) != compact_alnum(orig_name)
                {
                    title_queries.push(LyricSearchQuery {
                        album: base_params.album.clone(),
                        artist: None,
                        duration: base_params.duration,
                        name: Some(variant),
                    });
                }
            }
            for q in title_queries {
                if !record_query(&mut executed_queries, &q) {
                    continue;
                }
                let (ok, items) = self.search_all_sources(&q, sources).await;
                had_success |= ok;
                merge_pool(&mut pool, items);
            }
            let title_only_base = LyricSearchQuery {
                artist: None,
                ..base_params.clone()
            };
            let snapshot: Vec<_> = pool.values().cloned().collect();
            let title_ranked: Vec<InternetProviderLyricSearchResponse> =
                order_search_results(&title_only_base, &snapshot)
                    .into_iter()
                    .filter(|c| is_plausible_title_only_match(c, base_params))
                    .collect();
            if !title_ranked.is_empty() {
                return (had_success, title_ranked);
            }
        }

        (had_success, Vec::new())
    }

    async fn fetch_best_match(
        &self,
        best_match: &InternetProviderLyricSearchResponse,
        options: &LyricsFetchOptions,
    ) -> Option<ProviderLyricsResult> {
        let query = LyricGetQuery {
            remote_song_id: best_match.id.clone(),
            remote_source: best_match.source,
        };
        let mut result = self.get_remote_lyrics_by_id(&query, options).await?;
        result.lyrics.artist = best_match.artist.clone();
        result.lyrics.name = best_match.name.clone();
        result.lyrics.match_confidence = Some(1.0 - best_match.score.unwrap_or(1.0));
        Some(result)
    }

    async fn ensure_requested_overlays(
        &self,
        scope: &Scope,
        entry: &LyricsCacheRecord,
        options: &LyricsFetchOptions,
        fingerprint: &str,
    ) -> Option<ProviderLyricsResult> {
        let cached = entry.result.as_ref()?;
        let need_roma = options.fetch_romanization && !entry.overlays.romanization;
        let need_trans = options.fetch_translation && !entry.overlays.translation;
        let Some(remote_id) = cached.lyrics.remote_id.as_deref() else {
            return Some(cached.clone());
        };
        if !need_roma && !need_trans {
            return Some(cached.clone());
        }
        let query = LyricGetQuery {
            remote_song_id: remote_id.to_string(),
            remote_source: cached.lyrics.source,
        };
        let Some(refreshed) = self.get_remote_lyrics_by_id(&query, options).await else {
            return Some(cached.clone());
        };
        let mut merged = cached.clone();
        if merged.romanization.is_none() {
            merged.romanization = refreshed.romanization;
        }
        if merged.translation.is_none() {
            merged.translation = refreshed.translation;
        }
        let sources = if entry.sources.is_empty() {
            options.sources.clone()
        } else {
            merge_sources(&entry.sources, &options.sources)
        };
        self.cache.write_with_sources(
            scope,
            &merged,
            &entry.fallbacks,
            options,
            &sources,
            fingerprint,
        );
        Some(merged)
    }
}

fn build_search_params(song: &LyricsSongMetadata) -> LyricSearchQuery {
    let album = song
        .album
        .as_deref()
        .filter(|a| !a.is_empty())
        .unwrap_or(&song.name)
        .to_string();
    let mut artist_names: Vec<String> = Vec::new();
    for artist in &song.artists {
        let trimmed = artist.name.trim();
        if !trimmed.is_empty() && !artist_names.iter().any(|e| e == trimmed) {
            artist_names.push(trimmed.to_string());
        }
    }
    let artist = if !artist_names.is_empty() {
        Some(artist_names.join(", "))
    } else if !song.artist_name.trim().is_empty() {
        Some(song.artist_name.trim().to_string())
    } else if !song.album_artist_name.trim().is_empty() {
        Some(song.album_artist_name.trim().to_string())
    } else {
        None
    };
    LyricSearchQuery {
        album: Some(album),
        artist,
        duration: Some(song.duration / 1000.0),
        name: Some(song.name.clone()),
    }
}

fn is_acceptable_match(
    base_params: &LyricSearchQuery,
    candidate: Option<&InternetProviderLyricSearchResponse>,
) -> bool {
    let Some(cand) = candidate else {
        return false;
    };
    if cand.score.unwrap_or(1.0) > MATCH_THRESHOLD {
        return false;
    }
    is_plausible_match(cand, base_params)
}

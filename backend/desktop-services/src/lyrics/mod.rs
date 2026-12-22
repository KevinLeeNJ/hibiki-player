pub mod cache;
pub mod crypto;
pub mod matching;
pub mod model;
pub mod parsers;
pub mod providers;

use crate::lyrics::cache::{
    merge_sources, metadata_fingerprint, unsearched_sources, LyricsCache, LyricsCacheRecord,
};
use crate::lyrics::matching::{
    is_plausible_match, order_search_results, select_word_level_candidates,
    select_word_level_fallbacks, title_for_match_retry,
};
use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricGetQuery, LyricSearchQuery, LyricSource,
    LyricsFetchOptions, LyricsSongMetadata, ProviderLyricsResult, RemoteLyricsAutoResult,
};
use futures_util::future::join_all;
use music_local_store::{Scope, Store};
use parking_lot::Mutex;
use reqwest::redirect::Policy;
use std::collections::HashMap;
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

            // If a previous negative lookup happened before new lyric providers were enabled,
            // fall through to a fresh search across the updated source list.
            if cached.result.is_none() && !new_sources.is_empty() {
                // fall through
            } else if !is_word && !new_sources.is_empty() {
                let params = build_search_params(song);
                let mut name = song.name.clone();
                let (_, mut ranked) = self.search_and_rank(&params, &name, &new_sources).await;
                if !is_acceptable_match(&params, &name, ranked.first())
                    && options.ignore_title_translation
                {
                    if let Some(retry) = title_for_match_retry(&name) {
                        name = retry;
                        let (_, retry_ranked) =
                            self.search_and_rank(&params, &name, &new_sources).await;
                        ranked = retry_ranked;
                    }
                }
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
        let mut name = song.name.clone();
        let (mut had_success, mut ranked) =
            self.search_and_rank(&params, &name, &options.sources).await;

        if !is_acceptable_match(&params, &name, ranked.first()) && options.ignore_title_translation
        {
            if let Some(retry) = title_for_match_retry(&name) {
                name = retry;
                let (retry_ok, retry_ranked) =
                    self.search_and_rank(&params, &name, &options.sources).await;
                had_success = had_success || retry_ok;
                ranked = retry_ranked;
            }
        }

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

        if !is_acceptable_match(&params, &name, Some(&best_match)) {
            if had_success {
                self.cache
                    .write_negative(scope, &options.sources, &fingerprint);
            }
            return RemoteLyricsAutoResult {
                fallbacks: Vec::new(),
                result: None,
            };
        }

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
            if !is_plausible_match(candidate, &params) {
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
        for item in items {
            grouped.entry(item.source).or_default().push(item);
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

    async fn search_and_rank(
        &self,
        base_params: &LyricSearchQuery,
        name: &str,
        sources: &[LyricSource],
    ) -> (bool, Vec<InternetProviderLyricSearchResponse>) {
        let mut params = base_params.clone();
        params.name = Some(name.to_string());
        let (had_success, results) = self.search_all_sources(&params, sources).await;
        (had_success, order_search_results(&params, &results))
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
    let artist = song
        .artists
        .first()
        .map(|a| a.name.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| (!song.artist_name.is_empty()).then_some(song.artist_name.as_str()))
        .or_else(|| (!song.album_artist_name.is_empty()).then_some(song.album_artist_name.as_str()))
        .map(String::from);
    LyricSearchQuery {
        album: Some(album),
        artist,
        duration: Some(song.duration / 1000.0),
        name: Some(song.name.clone()),
    }
}

fn is_acceptable_match(
    base_params: &LyricSearchQuery,
    name: &str,
    candidate: Option<&InternetProviderLyricSearchResponse>,
) -> bool {
    let Some(cand) = candidate else {
        return false;
    };
    if cand.score.unwrap_or(1.0) > MATCH_THRESHOLD {
        return false;
    }
    let mut check = base_params.clone();
    check.name = Some(name.to_string());
    is_plausible_match(cand, &check)
}

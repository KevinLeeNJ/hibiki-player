use super::genre_rules::{
    fold_to_target_genre, fuse_qq_and_itunes, is_explicit_anime_title, is_explicit_game_ost,
    is_generic_artist, is_high_confidence_qq, is_reusable_studio_album, is_vocaloid_track,
    pick_embedded_genre, refine_pop_genre, GENRE_MODEL_VERSION,
};
use super::{build_track_classification, resolve_api_language};
use crate::streaming::clean::normalize_match_text;
use crate::streaming::model::SongAnchorHint;
use crate::streaming::providers::{external, qq};
use crate::streaming::song_match::first_artist_hint;
use music_local_store::{
    MetadataCacheEntry, Store, CLASSIFICATION_SOURCE_ONLINE, CLASSIFICATION_SOURCE_TAG,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::time::Instant;

const ALBUM_CACHE_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;
const MISS_COOLDOWN_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const ITUNES_BACKFILL_SPACING: Duration = Duration::from_millis(1200);
const ITUNES_429_BACKOFF: Duration = Duration::from_secs(15);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenreResolveInput {
    pub library_id: String,
    pub track_id: String,
    pub title: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub embedded_genres: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenreResolveOutcome {
    pub track_id: String,
    pub primary_genre: Option<String>,
    pub language: Option<String>,
    pub source: String,
    pub cached: bool,
}

#[derive(Serialize, Deserialize)]
struct CachedAlbumGenre {
    genre: String,
    language: Option<String>,
}

pub struct GenreResolver {
    itunes_next_at: tokio::sync::Mutex<Instant>,
}

impl Default for GenreResolver {
    fn default() -> Self {
        Self {
            itunes_next_at: tokio::sync::Mutex::new(Instant::now()),
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn album_cache_key(album: Option<&str>, artist: Option<&str>) -> Option<String> {
    if !is_reusable_studio_album(album, artist) {
        return None;
    }
    let pa = normalize_match_text(&first_artist_hint(artist)?);
    let alb = normalize_match_text(album?);
    (!pa.is_empty() && !alb.is_empty()).then(|| format!("genre:v2:album:{pa}:{alb}"))
}

fn miss_cache_key(library_id: &str, track_id: &str) -> String {
    format!("genre:v2:miss:{library_id}:{track_id}")
}

fn empty_outcome(track_id: &str, source: &str, cached: bool) -> GenreResolveOutcome {
    GenreResolveOutcome {
        track_id: track_id.to_string(),
        primary_genre: None,
        language: None,
        source: source.to_string(),
        cached,
    }
}

impl GenreResolver {
    async fn pace_itunes(&self, spaced: bool) {
        let mut slot = self.itunes_next_at.lock().await;
        let now = Instant::now();
        if *slot > now {
            tokio::time::sleep(*slot - now).await;
        }
        *slot = Instant::now()
            + if spaced {
                ITUNES_BACKFILL_SPACING
            } else {
                Duration::ZERO
            };
    }

    async fn backoff_itunes(&self) {
        let mut slot = self.itunes_next_at.lock().await;
        let target = Instant::now() + ITUNES_429_BACKOFF;
        if target > *slot {
            *slot = target;
        }
    }

    /// Resolves and persists one track's genre using Scheme E.
    /// `concurrent = true` for interactive playback; `false` for low-rate background backfill.
    pub async fn resolve_track(
        &self,
        store: &Arc<Mutex<Option<Store>>>,
        client: &reqwest::Client,
        input: &GenreResolveInput,
        concurrent: bool,
    ) -> GenreResolveOutcome {
        if input.title.trim().is_empty() {
            return empty_outcome(&input.track_id, "miss", false);
        }
        if let Some(existing) = read_up_to_date_classification(store, input) {
            return existing;
        }
        let now = now_ms();
        if is_vocaloid_track(&input.title, input.artist.as_deref()) {
            return self.persist_outcome(
                store,
                input,
                "vocaloid".into(),
                0.95,
                Some("ja"),
                CLASSIFICATION_SOURCE_ONLINE,
                false,
                now,
            );
        }
        let alb_key = album_cache_key(input.album.as_deref(), input.artist.as_deref());
        if let Some(hit) = alb_key
            .as_deref()
            .and_then(|k| read_album_cache(store, k, now))
        {
            return self.persist_outcome(
                store,
                input,
                hit.genre,
                0.85,
                hit.language.as_deref(),
                CLASSIFICATION_SOURCE_ONLINE,
                true,
                now,
            );
        }
        let miss_key = miss_cache_key(&input.library_id, &input.track_id);
        if !concurrent && has_fresh_cache(store, &miss_key, now) {
            return empty_outcome(&input.track_id, "cooldown", true);
        }

        let (qq_info, itunes_raw) = self.fetch_online_sources(client, input, concurrent).await;
        let qq_lan = qq_info.as_ref().and_then(|i| i.language.clone());
        let qq_folded = qq_info.as_ref().and_then(fold_qq_info);
        let it_folded = itunes_raw.as_deref().and_then(fold_to_target_genre);
        let fused = fuse_qq_and_itunes(it_folded, qq_folded.as_deref());

        let Some((genre, score, source)) = self
            .apply_cues_and_fallbacks(client, input, fused, qq_lan.as_deref(), concurrent)
            .await
        else {
            write_miss_cache(store, &miss_key, now);
            return GenreResolveOutcome {
                track_id: input.track_id.clone(),
                primary_genre: None,
                language: qq_lan,
                source: "miss".into(),
                cached: false,
            };
        };

        if let Some(ref key) = alb_key {
            if source == CLASSIFICATION_SOURCE_ONLINE && score >= 0.85 {
                write_album_cache(store, key, &genre, qq_lan.as_deref(), now);
            }
        }
        self.persist_outcome(
            store,
            input,
            genre,
            score,
            qq_lan.as_deref(),
            source,
            false,
            now,
        )
    }

    async fn fetch_online_sources(
        &self,
        client: &reqwest::Client,
        input: &GenreResolveInput,
        concurrent: bool,
    ) -> (Option<qq::QqSongGenreInfo>, Option<String>) {
        let hint = SongAnchorHint {
            title: input.title.clone(),
            duration_ms: input.duration_ms,
            artist: input.artist.clone(),
            album: input.album.clone(),
        };
        if concurrent {
            let it_fut = self.lookup_itunes_song(client, input, false);
            return tokio::join!(qq::fetch_song_genre_info(client, &hint), it_fut);
        }
        let q = qq::fetch_song_genre_info(client, &hint).await;
        let skip_itunes = q
            .as_ref()
            .and_then(fold_qq_info)
            .is_some_and(|g| is_high_confidence_qq(&g));
        let it = if skip_itunes {
            None
        } else {
            self.lookup_itunes_song(client, input, true).await
        };
        (q, it)
    }

    async fn lookup_itunes_song(
        &self,
        client: &reqwest::Client,
        input: &GenreResolveInput,
        spaced: bool,
    ) -> Option<String> {
        self.pace_itunes(spaced).await;
        let res = external::itunes_lookup_song_genre(
            client,
            &input.title,
            input.artist.as_deref(),
            input.duration_ms,
        )
        .await;
        if res.rate_limited {
            self.backoff_itunes().await;
        }
        res.genre
    }

    async fn apply_cues_and_fallbacks(
        &self,
        client: &reqwest::Client,
        input: &GenreResolveInput,
        mut resolved: Option<String>,
        qq_lan: Option<&str>,
        concurrent: bool,
    ) -> Option<(String, f32, &'static str)> {
        if matches!(resolved.as_deref(), Some("soundtrack") | None)
            && is_explicit_game_ost(
                &input.title,
                input.artist.as_deref(),
                input.album.as_deref(),
            )
        {
            resolved = Some("game_ost".into());
        } else if resolved.as_deref() == Some("soundtrack") && is_explicit_anime_title(&input.title)
        {
            resolved = Some("anime".into());
        }
        if let Some(g) = resolved {
            return Some((g, 0.9, CLASSIFICATION_SOURCE_ONLINE));
        }
        if let Some(spec) = pick_embedded_genre(&input.embedded_genres, true) {
            return Some((spec.to_string(), 0.7, CLASSIFICATION_SOURCE_TAG));
        }
        if !is_generic_artist(input.artist.as_deref()) {
            self.pace_itunes(!concurrent).await;
            let res = external::itunes_lookup_artist_genre(
                client,
                &input.title,
                input.artist.as_deref().unwrap_or(""),
            )
            .await;
            if res.rate_limited {
                self.backoff_itunes().await;
            }
            if let Some(g) = res.genre.as_deref().and_then(fold_to_target_genre) {
                return Some((g.to_string(), 0.65, CLASSIFICATION_SOURCE_ONLINE));
            }
        }
        let any_tag = pick_embedded_genre(&input.embedded_genres, false)?;
        let lang = resolve_api_language(qq_lan, None, Some(any_tag));
        Some((
            refine_pop_genre(any_tag, lang),
            0.6,
            CLASSIFICATION_SOURCE_TAG,
        ))
    }

    #[allow(clippy::too_many_arguments)]
    fn persist_outcome(
        &self,
        store: &Arc<Mutex<Option<Store>>>,
        input: &GenreResolveInput,
        primary_genre: String,
        score: f32,
        api_lang: Option<&str>,
        source: &str,
        cached: bool,
        now: i64,
    ) -> GenreResolveOutcome {
        let cached_lyrics = store
            .lock()
            .as_ref()
            .and_then(|db| db.cached_lyrics_text(&input.library_id, &input.track_id));
        let lang = resolve_api_language(api_lang, cached_lyrics.as_deref(), Some(&primary_genre));
        let final_genre = refine_pop_genre(&primary_genre, lang);
        let cls = build_track_classification(
            &input.library_id,
            &input.track_id,
            GENRE_MODEL_VERSION,
            final_genre.clone(),
            score,
            lang.map(|l| l.language),
            lang.map(|l| l.source),
            source,
            now,
        );
        if let Some(db) = store.lock().as_mut() {
            let _ = db.upsert_track_classification(&cls);
        }
        GenreResolveOutcome {
            track_id: input.track_id.clone(),
            primary_genre: Some(final_genre),
            language: lang.map(|l| l.language.as_str().to_string()),
            source: source.to_string(),
            cached,
        }
    }
}

fn fold_qq_info(info: &qq::QqSongGenreInfo) -> Option<String> {
    let raw = info.genres.first()?;
    let folded = fold_to_target_genre(raw)?;
    let lang = resolve_api_language(info.language.as_deref(), None, Some(folded));
    Some(refine_pop_genre(folded, lang))
}

fn read_up_to_date_classification(
    store: &Arc<Mutex<Option<Store>>>,
    input: &GenreResolveInput,
) -> Option<GenreResolveOutcome> {
    let guard = store.lock();
    let db = guard.as_ref()?;
    let cls = db
        .get_track_classification(&input.library_id, &input.track_id)
        .ok()??;
    if cls.is_locked || cls.model_version == GENRE_MODEL_VERSION {
        return Some(GenreResolveOutcome {
            track_id: input.track_id.clone(),
            primary_genre: Some(cls.primary_genre),
            language: cls.language,
            source: cls.source,
            cached: true,
        });
    }
    None
}

fn read_album_cache(
    store: &Arc<Mutex<Option<Store>>>,
    key: &str,
    now: i64,
) -> Option<CachedAlbumGenre> {
    let guard = store.lock();
    let db = guard.as_ref()?;
    let (entry, is_stale) = db.get_metadata_cache_swr(key, now, 0).ok()??;
    if is_stale || entry.status != "hit" {
        return None;
    }
    serde_json::from_str(&entry.payload_json).ok()
}

fn has_fresh_cache(store: &Arc<Mutex<Option<Store>>>, key: &str, now: i64) -> bool {
    let guard = store.lock();
    let Some(db) = guard.as_ref() else {
        return false;
    };
    matches!(db.get_metadata_cache_swr(key, now, 0), Ok(Some((_, false))))
}

fn write_album_cache(
    store: &Arc<Mutex<Option<Store>>>,
    key: &str,
    genre: &str,
    language: Option<&str>,
    now: i64,
) {
    let Ok(payload_json) = serde_json::to_string(&CachedAlbumGenre {
        genre: genre.to_string(),
        language: language.map(str::to_string),
    }) else {
        return;
    };
    let entry = MetadataCacheEntry {
        cache_key: key.to_string(),
        entity_type: "genre_album".into(),
        source_platform: Some(GENRE_MODEL_VERSION.into()),
        byte_size: (key.len() + payload_json.len()) as i64,
        payload_json,
        status: "hit".into(),
        fetched_at: now,
        accessed_at: now,
        expires_at: now + ALBUM_CACHE_TTL_MS,
    };
    if let Some(db) = store.lock().as_mut() {
        let _ = db.put_metadata_cache(&entry);
    }
}

fn write_miss_cache(store: &Arc<Mutex<Option<Store>>>, key: &str, now: i64) {
    let payload_json = "{}".to_string();
    let entry = MetadataCacheEntry {
        cache_key: key.to_string(),
        entity_type: "genre_miss".into(),
        source_platform: None,
        byte_size: (key.len() + payload_json.len()) as i64,
        payload_json,
        status: "miss".into(),
        fetched_at: now,
        accessed_at: now,
        expires_at: now + MISS_COOLDOWN_TTL_MS,
    };
    if let Some(db) = store.lock().as_mut() {
        let _ = db.put_metadata_cache(&entry);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_local_store::TrackClassification;

    #[tokio::test]
    async fn vocaloid_resolves_offline_and_respects_locked_and_album_cache() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Mutex::new(Some(
            Store::open(&dir.path().join("genre-v2.sqlite")).unwrap(),
        )));
        let client = reqwest::Client::new();
        let resolver = GenreResolver::default();

        // 1. Vocaloid resolves offline with 0 HTTP requests
        let voc = GenreResolveInput {
            library_id: "lib1".into(),
            track_id: "t-voc".into(),
            title: "ゴーストルール（幽灵法则）".into(),
            artist: Some("DECO*27 / 初音ミク".into()),
            album: Some("GHOST".into()),
            duration_ms: Some(210_000),
            embedded_genres: vec![],
        };
        let out = resolver.resolve_track(&store, &client, &voc, false).await;
        assert_eq!(out.primary_genre.as_deref(), Some("vocaloid"));
        assert!(!out.cached);

        // 2. Locked manual classification is never overwritten
        {
            let mut guard = store.lock();
            guard
                .as_mut()
                .unwrap()
                .set_manual_track_classifications("lib1", &["t-lock".into()], "jazz", None, 100)
                .unwrap();
        }
        let locked_in = GenreResolveInput {
            library_id: "lib1".into(),
            track_id: "t-lock".into(),
            title: "Blessing (feat. 初音ミク)".into(),
            artist: Some("halyosy / 初音ミク".into()),
            album: None,
            duration_ms: None,
            embedded_genres: vec![],
        };
        let locked_out = resolver
            .resolve_track(&store, &client, &locked_in, true)
            .await;
        assert_eq!(locked_out.primary_genre.as_deref(), Some("jazz"));
        assert!(locked_out.cached);

        // 3. Studio album cache is reused across tracks on the same album
        let key = album_cache_key(Some("瓦合"), Some("草东没有派对")).unwrap();
        write_album_cache(&store, &key, "rock", Some("国语"), now_ms());
        let alb_in = GenreResolveInput {
            library_id: "lib1".into(),
            track_id: "t-alb".into(),
            title: "但".into(),
            artist: Some("草东没有派对".into()),
            album: Some("瓦合".into()),
            duration_ms: Some(200_000),
            embedded_genres: vec![],
        };
        let alb_out = resolver
            .resolve_track(&store, &client, &alb_in, false)
            .await;
        assert_eq!(alb_out.primary_genre.as_deref(), Some("rock"));
        assert!(alb_out.cached);

        // 4. Old online-genre-v1 track is NOT treated as up-to-date
        {
            let mut guard = store.lock();
            guard
                .as_mut()
                .unwrap()
                .upsert_track_classification(&TrackClassification {
                    library_id: "lib1".into(),
                    track_id: "t-old".into(),
                    model_version: "online-genre-v1".into(),
                    primary_genre: "pop".into(),
                    primary_score: 0.9,
                    sub_genres: vec![],
                    language: None,
                    language_source: None,
                    source: "online".into(),
                    is_locked: false,
                    updated_at: 100,
                })
                .unwrap();
        }
        let old_in = GenreResolveInput {
            library_id: "lib1".into(),
            track_id: "t-old".into(),
            title: "CH4NGE (feat. 可不)".into(),
            artist: Some("Giga / 可不".into()),
            album: None,
            duration_ms: None,
            embedded_genres: vec![],
        };
        let upgraded = resolver
            .resolve_track(&store, &client, &old_in, false)
            .await;
        assert_eq!(upgraded.primary_genre.as_deref(), Some("vocaloid"));
        assert!(!upgraded.cached);

        // 5. Miss cooldown skips repeated background lookups
        let miss_key = miss_cache_key("lib1", "t-miss");
        write_miss_cache(&store, &miss_key, now_ms());
        let miss_in = GenreResolveInput {
            library_id: "lib1".into(),
            track_id: "t-miss".into(),
            title: "Unknown Obscure Song".into(),
            artist: Some("Nobody".into()),
            album: None,
            duration_ms: None,
            embedded_genres: vec![],
        };
        let miss_out = resolver
            .resolve_track(&store, &client, &miss_in, false)
            .await;
        assert_eq!(miss_out.primary_genre, None);
        assert_eq!(miss_out.source, "cooldown");
        assert!(miss_out.cached);
    }
}

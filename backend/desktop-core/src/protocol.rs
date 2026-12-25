use crate::events::{AudioEventTracker, BackendEvent};
use crate::media_session::{self, MediaSession};
use crate::power_activity::PowerActivity;
use crate::protocol_audio::execute_audio_command;
use crate::protocol_helpers::{output_devices, sanitize_error_message};
use crate::services::{self, Services};
use crate::storage::{self, Storage};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

pub const AUDIO_POLL_INTERVAL: Duration = Duration::from_millis(100);
pub const AUDIO_BUFFERING_POLL_INTERVAL: Duration = Duration::from_millis(20);

pub struct Session {
    started: Instant,
    engine: Option<music_audio_engine::Engine>,
    media_session: MediaSession,
    power_activity: PowerActivity,
    storage: Storage,
    services: Services,
    audio_tracker: AudioEventTracker,
    force_audio_push: bool,
}

impl Default for Session {
    fn default() -> Self {
        Self::new()
    }
}

impl Session {
    pub fn new() -> Self {
        Self::build(MediaSession::default(), Arc::new(|_| {}))
    }

    pub fn with_senders(
        action_sender: mpsc::Sender<media_session::Action>,
        event_sender: Arc<dyn Fn(BackendEvent) + Send + Sync>,
    ) -> Self {
        Self::build(
            MediaSession::with_action_sender(action_sender),
            event_sender,
        )
    }

    fn build(
        media_session: MediaSession,
        event_sender: Arc<dyn Fn(BackendEvent) + Send + Sync>,
    ) -> Self {
        let storage = Storage::default();
        let services = Services::new(storage.shared_store(), event_sender);
        Self {
            started: Instant::now(),
            engine: None,
            media_session,
            power_activity: PowerActivity::default(),
            storage,
            services,
            audio_tracker: AudioEventTracker::default(),
            force_audio_push: false,
        }
    }

    pub fn poll_audio_events(&mut self) -> Vec<BackendEvent> {
        let Some(engine) = self.engine.as_mut() else {
            self.power_activity.set_active(false);
            return Vec::new();
        };
        let force = std::mem::take(&mut self.force_audio_push);
        let snapshot = engine.snapshot();
        let waveforms = engine.take_waveforms();
        let loudness_updates = engine.take_loudness_updates();
        if !loudness_updates.is_empty() {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_millis() as i64);
            let shared = self.storage.shared_store();
            let mut guard = shared.lock();
            if let Some(store) = guard.as_mut() {
                for update in loudness_updates {
                    let _ = store.put_track_loudness(
                        &update.cache_key,
                        update.track_gain_db,
                        update.track_peak,
                        now,
                    );
                }
            }
        }
        let mut events = Vec::with_capacity(1 + waveforms.len());
        if let Some(event) = self.audio_tracker.evaluate(snapshot, force, Instant::now()) {
            events.push(event);
        }
        self.power_activity
            .set_active(self.audio_tracker.needs_active_poll());
        for update in waveforms {
            events.push(BackendEvent::WaveformReady {
                features: update.features,
                instance_id: update.instance_id,
                peaks: update.peaks,
                partial: update.partial,
            });
        }
        events
    }

    pub fn needs_audio_poll(&self) -> bool {
        self.engine.as_ref().is_some_and(|engine| {
            self.force_audio_push || self.audio_tracker.needs_active_poll() || engine.needs_poll()
        })
    }

    pub fn audio_poll_interval(&self) -> Option<Duration> {
        if !self.needs_audio_poll() {
            return None;
        }
        if self.force_audio_push || self.audio_tracker.is_buffering() {
            Some(AUDIO_BUFFERING_POLL_INTERVAL)
        } else {
            Some(AUDIO_POLL_INTERVAL)
        }
    }

    pub fn cover_cache(&self) -> Option<Arc<music_desktop_services::cover_cache::CoverArtCache>> {
        self.services.cover_cache()
    }

    pub fn settings_store(&self) -> Option<Arc<music_desktop_services::settings::SettingsStore>> {
        self.services.settings_store()
    }

    pub fn shared_store(&self) -> Arc<parking_lot::Mutex<Option<music_local_store::Store>>> {
        self.storage.shared_store()
    }

    pub fn unload_recommendation_indexes(&self) {
        self.services.unload_recommendation_indexes();
    }

    pub fn visualizer_samples_raw(
        &self,
    ) -> Result<Option<music_audio_engine::model::RawVisualizerSamples>, String> {
        let Some(engine) = self.engine.as_ref() else {
            return Ok(None);
        };
        engine
            .visualizer_samples_raw()
            .map_err(|error| sanitize_error_message(&error.to_string()))
    }

    /// Executes a synchronous method or spawns an async service request directly onto `reply_tx`.
    /// Returns `true` if the session should shut down after handling the call.
    pub fn handle_call(
        &mut self,
        method: &str,
        params: Option<Value>,
        reply_tx: oneshot::Sender<Result<Value, String>>,
    ) -> bool {
        if services::METHODS.contains(&method) {
            self.services
                .spawn_request(method.to_string(), params, reply_tx);
            return false;
        }
        let result = self
            .execute(method, params.as_ref())
            .map_err(|(code, message)| format!("{code}: {message}"));
        let _ = reply_tx.send(result);
        method == "shutdown"
    }

    fn execute(
        &mut self,
        method: &str,
        params: Option<&Value>,
    ) -> Result<Value, (&'static str, Cow<'static, str>)> {
        let result = match method {
            "health" => {
                json!({ "method": method, "uptimeMs": self.started.elapsed().as_millis() as u64 })
            }
            "listOutputDevices" => output_devices().map_err(|(c, m)| (c, Cow::Borrowed(m)))?,
            "syncMediaSession" => self
                .sync_media_session(params)
                .map_err(|(c, m)| (c, Cow::Borrowed(m)))?,
            "setSuspended" => self
                .set_suspended(params)
                .map_err(|(c, m)| (c, Cow::Borrowed(m)))?,
            _ if crate::protocol_audio::METHODS.contains(&method) => {
                let shared_store = self.storage.shared_store();
                return execute_audio_command(
                    &mut self.engine,
                    &mut self.force_audio_push,
                    &shared_store,
                    method,
                    params,
                )
                .map_err(|error| {
                    let sanitized = sanitize_error_message(&error.to_string());
                    eprintln!("Audio command failed: {sanitized}");
                    ("AUDIO_ERROR", Cow::Owned(sanitized))
                });
            }
            "shutdown" => {
                self.engine = None;
                let _ = self.media_session.sync(None);
                self.power_activity.set_active(false);
                self.services.shutdown();
                json!({ "method": method })
            }
            _ if storage::METHODS.contains(&method) => self
                .storage
                .execute(method, params)
                .map_err(|(c, m)| (c, Cow::Borrowed(m)))?,
            _ => return Err(("UNSUPPORTED_METHOD", Cow::Borrowed("Unsupported method"))),
        };
        Ok(result)
    }

    fn sync_media_session(
        &mut self,
        params: Option<&Value>,
    ) -> Result<Value, (&'static str, &'static str)> {
        let input = params
            .cloned()
            .ok_or(("INVALID_REQUEST", "Missing media session state"))?;
        let state: Option<media_session::State> = serde_json::from_value(input)
            .map_err(|_| ("INVALID_REQUEST", "Invalid media session state"))?;
        if state.as_ref().is_some_and(|state| !state.is_valid()) {
            return Err(("INVALID_REQUEST", "Invalid media session state"));
        }
        let actions = self.media_session.sync(state).map_err(|error| {
            eprintln!("Native media session failed: {error}");
            ("MEDIA_SESSION_ERROR", "Native media session unavailable")
        })?;
        Ok(json!({ "method": "syncMediaSession", "actions": actions }))
    }

    fn set_suspended(
        &mut self,
        params: Option<&Value>,
    ) -> Result<Value, (&'static str, &'static str)> {
        let suspended = params
            .and_then(Value::as_bool)
            .ok_or(("INVALID_REQUEST", "Invalid suspend state"))?;
        if let Some(engine) = &mut self.engine {
            engine.set_suspended(suspended).map_err(|error| {
                eprintln!("Audio suspend failed: {error}");
                ("AUDIO_ERROR", "Could not update audio suspend state")
            })?;
            self.force_audio_push = true;
        }
        Ok(json!({ "method": "setSuspended" }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(
        session: &mut Session,
        method: &str,
        params: Option<Value>,
    ) -> (Result<Value, String>, bool) {
        let (tx, mut rx) = oneshot::channel();
        let shutdown = session.handle_call(method, params, tx);
        let result = rx.try_recv().expect("sync reply sent");
        (result, shutdown)
    }

    #[test]
    fn service_routes_use_the_requested_method_and_keep_errors() {
        let mut session = Session::new();
        let mut request = |method, params| {
            let (tx, rx) = oneshot::channel();
            assert!(!session.handle_call(method, params, tx));
            rx.blocking_recv().unwrap()
        };
        let reply = request("mprisUpdate", Some(json!({}))).unwrap();
        assert_eq!(reply, json!({ "method": "mprisUpdate" }));
        let group = request("dlnaGroupGetState", None).unwrap();
        assert_eq!(group["method"], "dlnaGroupGetState");
        assert!(group["data"].is_array());
        let model_status = request("recommendationModelStatus", None).unwrap();
        assert_eq!(model_status["method"], "recommendationModelStatus");
        assert!(model_status["data"]["model"].is_object());
        for method in [
            "settingsGet",
            "serverCacheGet",
            "localLibraryQuery",
            "lyricsSearch",
            "lyricsGetBilibili",
            "recommendSongs",
            "recommendAlbums",
            "recordPlaybackEvent",
            "recommendationModelControl",
            "recommendationGenres",
            "recommendationGetClassifications",
            "recommendationSetTrackGenres",
            "recommendationClearTrackGenres",
            "recommendationAnalyzeRemoteTracks",
            "recommendationResolveGenres",
            "recommendationStartGenreBackfill",
            "streamingBiliPages",
            "japaneseLyrics",
            "coverArtGet",
            "dlnaSeek",
        ] {
            assert!(
                request(method, None)
                    .unwrap_err()
                    .starts_with("INVALID_REQUEST:"),
                "{method}"
            );
        }
        for method in ["customThemesGet", "customThemesReload"] {
            assert!(request(method, None)
                .unwrap_err()
                .starts_with("NOT_INITIALIZED:"));
        }
        assert!(request("lyricsUnknown", None)
            .unwrap_err()
            .starts_with("UNSUPPORTED_METHOD:"));
    }

    #[test]
    fn direct_session_handles_health_storage_errors_and_shutdown() {
        let mut session = Session::new();

        let (health, shutdown) = call(&mut session, "health", None);
        assert!(!shutdown);
        assert_eq!(health.unwrap()["method"], "health");

        let (unsupported, shutdown) = call(&mut session, "play", None);
        assert!(!shutdown);
        assert!(unsupported.unwrap_err().starts_with("UNSUPPORTED_METHOD:"));

        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("store.sqlite");
        let (opened, _) = call(&mut session, "storeOpen", Some(json!({ "path": db_path })));
        assert!(opened.is_ok());

        let peaks: Vec<u8> = (0u8..=255).collect();
        let wf_key = json!({ "cacheKey": "srv:song-1:1" });
        let (put, _) = call(
            &mut session,
            "waveformPut",
            Some(json!({
                "cacheKey": "srv:song-1:1",
                "peaks": peaks
            })),
        );
        assert!(put.is_ok());

        let (got, _) = call(&mut session, "waveformGet", Some(wf_key));
        assert_eq!(got.unwrap()["peaks"], json!(peaks));

        let (done, shutdown) = call(&mut session, "shutdown", None);
        assert!(shutdown);
        assert_eq!(done.unwrap()["method"], "shutdown");
    }

    #[test]
    fn audio_poll_interval_accelerates_while_push_pending_or_buffering() {
        let mut session = Session::new();
        assert_eq!(session.audio_poll_interval(), None);

        session.engine = Some(music_audio_engine::Engine::new().unwrap());
        assert_eq!(session.audio_poll_interval(), None);

        session.force_audio_push = true;
        assert_eq!(
            session.audio_poll_interval(),
            Some(AUDIO_BUFFERING_POLL_INTERVAL)
        );

        session.force_audio_push = false;
        let now = Instant::now();
        let make_snapshot = |buffering: bool| music_audio_engine::model::Snapshot {
            instance_id: Some("track-1".into()),
            queue_revision: 1,
            position: 0.0,
            duration: 180.0,
            paused: false,
            buffering,
            ended: false,
            error: None,
            underruns: 0,
            endpoint_buffer_empty: 0,
            low_endpoint_padding: 0,
            max_callback_gap_ms: 0.0,
            recoveries: 0,
            sample_rate: 48_000,
            source_sample_rate: 44_100,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            output: None,
            output_latency_ms: 10.0,
            transition_rate_mismatch: false,
        };
        let _ = session
            .audio_tracker
            .evaluate(make_snapshot(true), false, now);
        assert_eq!(
            session.audio_poll_interval(),
            Some(AUDIO_BUFFERING_POLL_INTERVAL)
        );

        let _ = session.audio_tracker.evaluate(
            make_snapshot(false),
            false,
            now + Duration::from_millis(40),
        );
        assert_eq!(session.audio_poll_interval(), Some(AUDIO_POLL_INTERVAL));
    }
}

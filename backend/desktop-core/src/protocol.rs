use serde_json::{json, Value};

use crate::events::{event_frame, AudioEventTracker, BackendEvent};
use crate::furigana;
use crate::media_session::{self, MediaSession};
use crate::memory_pressure::MemoryPressureLevel;
use crate::power_activity::PowerActivity;
use crate::protocol_audio::execute_audio_command;
use crate::protocol_helpers::{output_devices, sanitize_error_message, valid_envelope};
use crate::services::{self, Services};
use crate::storage::{self, Storage};
use std::borrow::Cow;
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

pub const PROTOCOL_VERSION: u64 = 3;
pub const CAPABILITIES: [&str; 4] = ["health", "listOutputDevices", "audio", "storage"];
pub const AUDIO_POLL_INTERVAL: Duration = Duration::from_millis(100);
pub const AUDIO_BUFFERING_POLL_INTERVAL: Duration = Duration::from_millis(20);

pub enum DispatchOutcome {
    Immediate(Value, bool),
    Deferred,
}

pub struct Session {
    id: String,
    started: Instant,
    ready: bool,
    engine: Option<music_audio_engine::Engine>,
    media_session: MediaSession,
    power_activity: PowerActivity,
    storage: Storage,
    services: Services,
    audio_tracker: AudioEventTracker,
    force_audio_push: bool,
}

impl Session {
    #[allow(dead_code)]
    pub fn new(id: String) -> Self {
        Self::build(id, MediaSession::default(), Arc::new(|_| {}))
    }

    pub fn with_senders(
        id: String,
        action_sender: mpsc::Sender<media_session::Action>,
        event_sender: Arc<dyn Fn(BackendEvent) + Send + Sync>,
    ) -> Self {
        Self::build(
            id,
            MediaSession::with_action_sender(action_sender),
            event_sender,
        )
    }

    fn build(
        id: String,
        media_session: MediaSession,
        event_sender: Arc<dyn Fn(BackendEvent) + Send + Sync>,
    ) -> Self {
        let storage = Storage::default();
        let services = Services::new(storage.shared_store(), event_sender);
        Self {
            id,
            started: Instant::now(),
            ready: false,
            engine: None,
            media_session,
            power_activity: PowerActivity::default(),
            storage,
            services,
            audio_tracker: AudioEventTracker::default(),
            force_audio_push: false,
        }
    }

    pub fn poll_audio_events(&mut self) -> Vec<Value> {
        if !self.ready {
            return Vec::new();
        }
        let Some(engine) = self.engine.as_mut() else {
            self.power_activity.set_active(false);
            return Vec::new();
        };
        let force = std::mem::take(&mut self.force_audio_push);
        let snapshot = engine.snapshot();
        let waveforms = engine.take_waveforms();
        let mut frames = Vec::with_capacity(1 + waveforms.len());
        if let Some(event) = self.audio_tracker.evaluate(snapshot, force, Instant::now()) {
            frames.push(event_frame(&self.id, event));
        }
        self.power_activity
            .set_active(self.audio_tracker.needs_active_poll());
        for (instance_id, peaks, partial) in waveforms {
            frames.push(event_frame(
                &self.id,
                BackendEvent::WaveformReady {
                    instance_id,
                    peaks,
                    partial,
                },
            ));
        }
        frames
    }

    pub fn needs_audio_poll(&self) -> bool {
        self.ready
            && self.engine.as_ref().is_some_and(|engine| {
                self.force_audio_push
                    || self.audio_tracker.needs_active_poll()
                    || engine.needs_poll()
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

    pub fn media_action_frame(&self, action: media_session::Action) -> Option<Value> {
        self.ready
            .then(|| event_frame(&self.id, BackendEvent::MediaRemoteAction { action }))
    }

    pub fn memory_pressure_frame(&self, level: MemoryPressureLevel) -> Option<Value> {
        self.ready
            .then(|| event_frame(&self.id, BackendEvent::MemoryPressure { level }))
    }

    pub fn service_event_frame(&self, event: BackendEvent) -> Option<Value> {
        self.ready.then(|| event_frame(&self.id, event))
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

    pub fn cover_cache(&self) -> Option<Arc<music_desktop_services::cover_cache::CoverArtCache>> {
        self.services.cover_cache()
    }

    pub fn settings_store(&self) -> Option<Arc<music_desktop_services::settings::SettingsStore>> {
        self.services.settings_store()
    }

    pub fn shared_store(&self) -> Arc<parking_lot::Mutex<Option<music_local_store::Store>>> {
        self.storage.shared_store()
    }

    fn validate_request<'a>(&self, request: &'a Value) -> Result<(&'a str, &'a str), Value> {
        let request_id = request.get("requestId").and_then(Value::as_str);
        let Some(request_id) = request_id.filter(|id| !id.is_empty() && id.len() <= 128) else {
            return Err(self.error("invalid", "INVALID_REQUEST", "Invalid request ID"));
        };
        if request.get("protocolVersion").and_then(Value::as_u64) != Some(PROTOCOL_VERSION) {
            return Err(self.error(
                request_id,
                "PROTOCOL_MISMATCH",
                "Unsupported protocol version",
            ));
        }
        if !valid_envelope(request) {
            return Err(self.error(request_id, "INVALID_REQUEST", "Invalid request envelope"));
        }
        let method = request["method"].as_str().expect("validated method");
        if method != "hello" && !self.ready {
            return Err(self.error(request_id, "NOT_READY", "Handshake required"));
        }
        Ok((request_id, method))
    }

    pub fn dispatch_or_spawn(
        &mut self,
        mut request: Value,
        async_reply_tx: &mpsc::Sender<Value>,
    ) -> DispatchOutcome {
        let (request_id, method) = match self.validate_request(&request) {
            Ok((id, m)) => (id.to_string(), m.to_string()),
            Err(err_frame) => return DispatchOutcome::Immediate(err_frame, false),
        };
        if services::is_service_method(&method) {
            let params = request.as_object_mut().and_then(|obj| obj.remove("params"));
            self.services.spawn_request(
                self.id.clone(),
                request_id,
                method,
                params,
                async_reply_tx.clone(),
            );
            return DispatchOutcome::Deferred;
        }
        let (response, shutdown) =
            self.dispatch_validated(&request_id, &method, request.get("params"));
        DispatchOutcome::Immediate(response, shutdown)
    }

    #[allow(dead_code)]
    pub fn dispatch(&mut self, request: Value) -> (Value, bool) {
        match self.validate_request(&request) {
            Ok((request_id, method)) => {
                self.dispatch_validated(request_id, method, request.get("params"))
            }
            Err(err_frame) => (err_frame, false),
        }
    }

    fn dispatch_validated(
        &mut self,
        request_id: &str,
        method: &str,
        params: Option<&Value>,
    ) -> (Value, bool) {
        let response = match self.execute(method, params) {
            Ok(result) => json!({ "protocolVersion": PROTOCOL_VERSION, "sessionId": self.id,
                "requestId": request_id, "result": result }),
            Err((code, message)) => self.error(request_id, code, &message),
        };
        (response, method == "shutdown")
    }

    fn execute(
        &mut self,
        method: &str,
        params: Option<&Value>,
    ) -> Result<Value, (&'static str, Cow<'static, str>)> {
        let result = match method {
            "hello" => {
                self.ready = true;
                json!({ "method": method, "capabilities": CAPABILITIES })
            }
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
            "japaneseLyrics" => {
                furigana::execute(params).map_err(|(c, m)| (c, Cow::Borrowed(m)))?
            }
            "load" | "configure" | "seek" | "setPaused" | "stop" | "snapshot" | "prepareNext"
            | "visualizerSamples" => {
                return execute_audio_command(
                    &mut self.engine,
                    &mut self.force_audio_push,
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

    fn error(&self, request_id: &str, code: &str, message: &str) -> Value {
        json!({ "protocolVersion": PROTOCOL_VERSION, "sessionId": self.id,
            "requestId": request_id, "error": { "code": code, "message": message } })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(method: &str) -> Value {
        json!({ "protocolVersion": PROTOCOL_VERSION, "requestId": "test", "method": method })
    }

    #[test]
    fn handshake_and_errors_are_explicit() {
        let mut session = Session::new("session".into());
        assert_eq!(
            session.dispatch(request("health")).0["error"]["code"],
            "NOT_READY"
        );
        let mut incompatible = request("hello");
        incompatible["protocolVersion"] = json!(PROTOCOL_VERSION - 1);
        assert_eq!(
            session.dispatch(incompatible).0["error"]["code"],
            "PROTOCOL_MISMATCH"
        );
        assert_eq!(
            session.dispatch(request("hello")).0["result"]["capabilities"],
            json!(CAPABILITIES)
        );
        assert_eq!(
            session.dispatch(request("health")).0["sessionId"],
            "session"
        );
        assert_eq!(
            session.dispatch(request("play")).0["error"]["code"],
            "UNSUPPORTED_METHOD"
        );
        let mut extra = request("health");
        extra["path"] = json!("arbitrary");
        assert_eq!(
            session.dispatch(extra).0["error"]["code"],
            "INVALID_REQUEST"
        );
        assert!(session.dispatch(request("shutdown")).1);
    }

    #[test]
    fn audio_poll_interval_accelerates_while_push_pending_or_buffering() {
        let mut session = Session::new("session".into());
        assert_eq!(session.audio_poll_interval(), None);

        session.ready = true;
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

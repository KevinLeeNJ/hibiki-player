use serde_json::{json, Value};

use crate::events::{event_frame, AudioEventTracker, BackendEvent};
use crate::media_session::{self, MediaSession};
use crate::storage::{self, Storage};
use std::borrow::Cow;
use std::sync::mpsc;
use std::time::Instant;

use music_audio_engine::model::{Settings, Track};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Load {
    track: Track,
    start: f64,
    paused: bool,
    settings: Settings,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Seek {
    position: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pause {
    paused: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PrepareNext {
    track: Option<Track>,
}

pub const PROTOCOL_VERSION: u64 = 3;
pub const CAPABILITIES: [&str; 4] = ["health", "listOutputDevices", "audio", "storage"];

pub struct Session {
    id: String,
    started: Instant,
    ready: bool,
    engine: Option<music_audio_engine::Engine>,
    media_session: MediaSession,
    storage: Storage,
    audio_tracker: AudioEventTracker,
    force_audio_push: bool,
}

impl Session {
    #[allow(dead_code)]
    pub fn new(id: String) -> Self {
        Self::build(id, MediaSession::default())
    }

    pub fn with_action_sender(id: String, sender: mpsc::Sender<media_session::Action>) -> Self {
        Self::build(id, MediaSession::with_action_sender(sender))
    }

    fn build(id: String, media_session: MediaSession) -> Self {
        Self {
            id,
            started: Instant::now(),
            ready: false,
            engine: None,
            media_session,
            storage: Storage::default(),
            audio_tracker: AudioEventTracker::default(),
            force_audio_push: false,
        }
    }

    pub fn poll_audio_event(&mut self) -> Option<Value> {
        if !self.ready {
            return None;
        }
        let force = std::mem::take(&mut self.force_audio_push);
        let snapshot = self.engine.as_mut()?.snapshot();
        let event = self
            .audio_tracker
            .evaluate(snapshot, force, Instant::now())?;
        Some(event_frame(&self.id, event))
    }

    pub fn needs_audio_poll(&self) -> bool {
        self.ready
            && self.engine.is_some()
            && (self.force_audio_push || self.audio_tracker.needs_active_poll())
    }

    pub fn media_action_frame(&self, action: media_session::Action) -> Option<Value> {
        if !self.ready {
            return None;
        }
        Some(event_frame(
            &self.id,
            BackendEvent::MediaRemoteAction { action },
        ))
    }

    pub fn dispatch(&mut self, request: Value) -> (Value, bool) {
        let request_id = request.get("requestId").and_then(Value::as_str);
        let Some(request_id) = request_id.filter(|id| !id.is_empty() && id.len() <= 128) else {
            return (
                self.error("invalid", "INVALID_REQUEST", "Invalid request ID"),
                false,
            );
        };
        if request.get("protocolVersion").and_then(Value::as_u64) != Some(PROTOCOL_VERSION) {
            return (
                self.error(
                    request_id,
                    "PROTOCOL_MISMATCH",
                    "Unsupported protocol version",
                ),
                false,
            );
        }
        if !valid_envelope(&request) {
            return (
                self.error(request_id, "INVALID_REQUEST", "Invalid request envelope"),
                false,
            );
        }
        let method = request["method"].as_str().expect("validated method");
        if method != "hello" && !self.ready {
            return (
                self.error(request_id, "NOT_READY", "Handshake required"),
                false,
            );
        }
        let response = match self.execute(method, request.get("params")) {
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
            "load" | "configure" | "seek" | "setPaused" | "stop" | "snapshot" | "prepareNext"
            | "visualizerSamples" => {
                return self.audio_command(method, params).map_err(|error| {
                    let sanitized = sanitize_error_message(&error.to_string());
                    eprintln!("Audio command failed: {sanitized}");
                    ("AUDIO_ERROR", Cow::Owned(sanitized))
                });
            }
            "shutdown" => json!({ "method": method }),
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

    fn audio_command(
        &mut self,
        method: &str,
        params: Option<&Value>,
    ) -> Result<Value, Box<dyn std::error::Error>> {
        if self.engine.is_none() {
            self.engine = Some(music_audio_engine::Engine::new()?);
        }
        let engine = self.engine.as_mut().expect("engine");
        let params = params.cloned().unwrap_or(Value::Null);
        match method {
            "load" => {
                let request: Load = serde_json::from_value(params)?;
                engine.load(
                    request.track,
                    request.start,
                    request.paused,
                    request.settings,
                )?;
                self.force_audio_push = true;
            }
            "configure" => {
                engine.configure(serde_json::from_value(params)?)?;
                self.force_audio_push = true;
            }
            "seek" => {
                let request: Seek = serde_json::from_value(params)?;
                engine.seek(request.position)?;
                self.force_audio_push = true;
            }
            "setPaused" => {
                let request: Pause = serde_json::from_value(params)?;
                engine.pause(request.paused);
                self.force_audio_push = true;
            }
            "stop" => {
                engine.stop();
                self.force_audio_push = true;
            }
            "prepareNext" => {
                let request: PrepareNext = serde_json::from_value(params)?;
                engine.prepare_next(request.track)?;
            }
            "visualizerSamples" => {
                return Ok(json!({ "method": method, "samples": engine.visualizer_samples()? }))
            }
            "snapshot" => return Ok(json!({ "method": method, "snapshot": engine.snapshot() })),
            _ => unreachable!("validated audio method"),
        }
        Ok(json!({ "method": method }))
    }

    fn error(&self, request_id: &str, code: &str, message: &str) -> Value {
        json!({ "protocolVersion": PROTOCOL_VERSION, "sessionId": self.id,
            "requestId": request_id, "error": { "code": code, "message": message } })
    }
}

fn sanitize_error_message(raw: &str) -> String {
    let mut sanitized = String::with_capacity(raw.len().min(200));
    let mut rest = raw;
    while let Some(idx) = rest.find("http://").or_else(|| rest.find("https://")) {
        sanitized.push_str(&rest[..idx]);
        sanitized.push_str("[redacted URL]");
        let after = &rest[idx..];
        let end = after
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>'))
            .unwrap_or(after.len());
        rest = &after[end..];
    }
    sanitized.push_str(rest);
    if sanitized.chars().count() > 200 {
        sanitized.chars().take(200).collect()
    } else if sanitized.is_empty() {
        "Audio command failed".to_string()
    } else {
        sanitized
    }
}

fn valid_envelope(request: &Value) -> bool {
    request.as_object().is_some_and(|object| {
        (object.len() == 3 || (object.len() == 4 && object.contains_key("params")))
            && object.contains_key("requestId")
            && object.contains_key("protocolVersion")
            && object.get("method").is_some_and(Value::is_string)
    })
}

fn output_devices() -> Result<Value, (&'static str, &'static str)> {
    let devices = music_audio_engine::platform::list_output_devices().map_err(|error| {
        eprintln!("Output device enumeration failed: {error}");
        ("DEVICE_ERROR", "Output device enumeration failed")
    })?;
    let devices: Vec<Value> = devices.into_iter().map(|device| {
        json!({ "id": device.id, "name": device.name, "isDefault": device.is_default })
    }).collect();
    Ok(json!({ "method": "listOutputDevices", "devices": devices }))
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
}

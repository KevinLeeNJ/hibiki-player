use crate::media_session;
use crate::memory_pressure::MemoryPressureLevel;
use crate::protocol::PROTOCOL_VERSION;
use music_audio_engine::model::Snapshot;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

pub const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(5);

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum BackendEvent {
    AudioStateChanged {
        snapshot: Snapshot,
    },
    PositionHeartbeat {
        snapshot: Snapshot,
    },
    MediaRemoteAction {
        action: media_session::Action,
    },
    MemoryPressure {
        level: MemoryPressureLevel,
    },
    #[serde(rename_all = "camelCase")]
    WaveformReady {
        instance_id: String,
        peaks: Vec<u8>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        partial: bool,
    },
    #[serde(rename_all = "camelCase")]
    CustomCssUpdated {
        content: String,
        exists: bool,
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    CustomThemesUpdated {
        themes: Vec<Value>,
    },
    #[serde(rename_all = "camelCase")]
    TagEditorProgress {
        processed: usize,
        total: usize,
    },
    #[serde(rename_all = "camelCase")]
    RemoteHostEvent {
        channel: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        payload: Option<Value>,
    },
    #[serde(rename_all = "camelCase")]
    DlnaHostEvent {
        channel: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        payload: Option<Value>,
    },
    #[serde(rename_all = "camelCase")]
    MprisAction {
        action: Value,
    },
}

pub fn event_frame(session_id: &str, event: BackendEvent) -> Value {
    json!({
        "protocolVersion": PROTOCOL_VERSION,
        "sessionId": session_id,
        "event": event,
    })
}

#[derive(Clone, PartialEq, Eq)]
struct EdgeSignature {
    instance_id: Option<String>,
    queue_revision: u64,
    paused: bool,
    buffering: bool,
    ended: bool,
    error: Option<String>,
    sample_rate: u32,
    source_sample_rate: u32,
    transition_rate_mismatch: bool,
    recoveries: u64,
    duration_ms: u64,
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    output_backend: Option<(
        std::mem::Discriminant<music_audio_engine::model::OutputBackend>,
        u32,
    )>,
}

impl EdgeSignature {
    fn from_snapshot(snapshot: &Snapshot) -> Self {
        Self {
            instance_id: snapshot.instance_id.clone(),
            queue_revision: snapshot.queue_revision,
            paused: snapshot.paused,
            buffering: snapshot.buffering,
            ended: snapshot.ended,
            error: snapshot.error.clone(),
            sample_rate: snapshot.sample_rate,
            source_sample_rate: snapshot.source_sample_rate,
            transition_rate_mismatch: snapshot.transition_rate_mismatch,
            recoveries: snapshot.recoveries,
            duration_ms: if snapshot.duration.is_finite() && snapshot.duration >= 0.0 {
                (snapshot.duration * 1000.0).round() as u64
            } else {
                0
            },
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            output_backend: snapshot.output.as_ref().map(|output| {
                (
                    std::mem::discriminant(&output.backend),
                    output.endpoint_buffer_frames,
                )
            }),
        }
    }
}

#[derive(Default)]
pub struct AudioEventTracker {
    last_edge: Option<EdgeSignature>,
    last_push: Option<Instant>,
}

impl AudioEventTracker {
    pub fn evaluate(
        &mut self,
        snapshot: Snapshot,
        force_state_change: bool,
        now: Instant,
    ) -> Option<BackendEvent> {
        let edge = EdgeSignature::from_snapshot(&snapshot);
        let edge_changed = self.last_edge.as_ref() != Some(&edge);
        if force_state_change || edge_changed {
            self.last_edge = Some(edge);
            self.last_push = Some(now);
            return Some(BackendEvent::AudioStateChanged { snapshot });
        }

        let is_actively_playing = !snapshot.paused
            && !snapshot.buffering
            && !snapshot.ended
            && snapshot.error.is_none()
            && snapshot.instance_id.is_some();

        if !is_actively_playing {
            return None;
        }

        let due = self
            .last_push
            .is_none_or(|last| now.saturating_duration_since(last) >= HEARTBEAT_INTERVAL);
        if due {
            self.last_push = Some(now);
            Some(BackendEvent::PositionHeartbeat { snapshot })
        } else {
            None
        }
    }

    pub fn needs_active_poll(&self) -> bool {
        let Some(edge) = &self.last_edge else {
            return false;
        };
        if edge.instance_id.is_none() {
            return false;
        }
        (!edge.paused && !edge.ended && edge.error.is_none()) || edge.buffering
    }

    pub fn is_buffering(&self) -> bool {
        self.last_edge.as_ref().is_some_and(|edge| edge.buffering)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_snapshot() -> Snapshot {
        Snapshot {
            instance_id: Some("track-1".into()),
            queue_revision: 1,
            position: 0.0,
            duration: 180.0,
            paused: false,
            buffering: false,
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
        }
    }

    #[test]
    fn emits_state_changes_on_edges_and_forced_commands() {
        let mut tracker = AudioEventTracker::default();
        let t0 = Instant::now();

        let snap = base_snapshot();
        assert!(matches!(
            tracker.evaluate(snap.clone(), false, t0),
            Some(BackendEvent::AudioStateChanged { .. })
        ));
        assert!(tracker.needs_active_poll());

        // Steady playback within 5s emits nothing.
        let mut s1 = snap.clone();
        s1.position = 1.0;
        assert!(tracker
            .evaluate(s1.clone(), false, t0 + Duration::from_secs(1))
            .is_none());

        // Forced state change (e.g. seek) emits AudioStateChanged.
        s1.position = 45.0;
        assert!(matches!(
            tracker.evaluate(s1, true, t0 + Duration::from_secs(1)),
            Some(BackendEvent::AudioStateChanged { .. })
        ));

        // Buffering edge emits AudioStateChanged.
        let mut buffering = snap.clone();
        buffering.buffering = true;
        assert!(matches!(
            tracker.evaluate(buffering, false, t0 + Duration::from_secs(2)),
            Some(BackendEvent::AudioStateChanged { .. })
        ));

        // Track committed (instance_id / queue_revision change) emits AudioStateChanged.
        let mut committed = snap.clone();
        committed.instance_id = Some("track-2".into());
        committed.queue_revision = 2;
        assert!(matches!(
            tracker.evaluate(committed.clone(), false, t0 + Duration::from_secs(3)),
            Some(BackendEvent::AudioStateChanged { .. })
        ));

        // Device / sample rate change emits AudioStateChanged.
        let mut rate_changed = committed.clone();
        rate_changed.sample_rate = 96_000;
        assert!(matches!(
            tracker.evaluate(rate_changed.clone(), false, t0 + Duration::from_secs(4)),
            Some(BackendEvent::AudioStateChanged { .. })
        ));

        // Error emits AudioStateChanged and stops active polling.
        let mut errored = rate_changed.clone();
        errored.error = Some("Device lost".into());
        errored.paused = true;
        assert!(matches!(
            tracker.evaluate(errored, false, t0 + Duration::from_secs(5)),
            Some(BackendEvent::AudioStateChanged { .. })
        ));
        assert!(!tracker.needs_active_poll());

        // Ended emits AudioStateChanged and stops active polling.
        let mut ended = rate_changed;
        ended.ended = true;
        assert!(matches!(
            tracker.evaluate(ended, false, t0 + Duration::from_secs(6)),
            Some(BackendEvent::AudioStateChanged { .. })
        ));
        assert!(!tracker.needs_active_poll());
    }

    #[test]
    fn emits_heartbeat_every_5_seconds_while_playing_and_zero_while_paused() {
        let mut tracker = AudioEventTracker::default();
        let t0 = Instant::now();
        let playing = base_snapshot();

        assert!(matches!(
            tracker.evaluate(playing.clone(), false, t0),
            Some(BackendEvent::AudioStateChanged { .. })
        ));
        assert!(tracker
            .evaluate(playing.clone(), false, t0 + Duration::from_millis(4999))
            .is_none());
        assert!(matches!(
            tracker.evaluate(playing.clone(), false, t0 + Duration::from_secs(5)),
            Some(BackendEvent::PositionHeartbeat { .. })
        ));

        // Pause emits one AudioStateChanged and then strictly 0 heartbeats.
        let mut paused = playing;
        paused.paused = true;
        assert!(matches!(
            tracker.evaluate(paused.clone(), false, t0 + Duration::from_secs(6)),
            Some(BackendEvent::AudioStateChanged { .. })
        ));
        assert!(!tracker.needs_active_poll());
        assert!(tracker
            .evaluate(paused, false, t0 + Duration::from_secs(60))
            .is_none());
    }

    #[test]
    fn tracks_buffering_state_for_faster_poll_cadence() {
        let mut tracker = AudioEventTracker::default();
        let t0 = Instant::now();
        assert!(!tracker.is_buffering());

        let mut buffering = base_snapshot();
        buffering.buffering = true;
        buffering.position = 0.0;
        let _ = tracker.evaluate(buffering, false, t0);
        assert!(tracker.is_buffering());
        assert!(tracker.needs_active_poll());

        let playing = base_snapshot();
        let _ = tracker.evaluate(playing, false, t0 + Duration::from_millis(50));
        assert!(!tracker.is_buffering());
        assert!(tracker.needs_active_poll());
    }
}

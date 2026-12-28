use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum MprisAction {
    Play,
    Pause,
    PlayPause,
    Stop,
    Next,
    Previous,
    Raise,
    Quit,
    Volume { volume: i32 },
    Shuffle { shuffle: bool },
    Repeat { repeat: String },
    Position { position: f64 },
    Seek { offset: f64 },
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MprisStateUpdate {
    pub position_sec: Option<f64>,
    pub seek_sec: Option<f64>,
    pub volume: Option<f64>,
    pub playback_status: Option<String>,
    pub repeat: Option<String>,
    pub shuffle: Option<bool>,
    pub lyrics: Option<String>,
    pub song: Option<Value>,
    pub image_url: Option<String>,
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod state {
    use super::MprisStateUpdate;
    use serde_json::Value;

    pub const NO_TRACK_PATH: &str = "/org/mpris/MediaPlayer2/TrackList/NoTrack";

    #[derive(Clone, Debug, Default, PartialEq, Eq)]
    pub struct MprisMetadata {
        pub track_id: String,
        pub length_us: i64,
        pub art_url: Option<String>,
        pub title: Option<String>,
        pub artists: Vec<String>,
        pub album: Option<String>,
        pub lyrics: Option<String>,
    }

    #[derive(Clone, Debug)]
    pub struct MprisState {
        pub playback_status: String,
        pub loop_status: String,
        pub shuffle: bool,
        pub volume: f64,
        pub position_us: i64,
        pub metadata: MprisMetadata,
    }

    #[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
    pub struct StateChanges {
        pub playback_status: bool,
        pub loop_status: bool,
        pub shuffle: bool,
        pub volume: bool,
        pub metadata: bool,
        pub seeked_us: Option<i64>,
    }

    impl StateChanges {
        pub fn any(self) -> bool {
            self.playback_status
                || self.loop_status
                || self.shuffle
                || self.volume
                || self.metadata
                || self.seeked_us.is_some()
        }
    }

    impl Default for MprisState {
        fn default() -> Self {
            Self {
                playback_status: "Stopped".into(),
                loop_status: "None".into(),
                shuffle: false,
                volume: 1.0,
                position_us: 0,
                metadata: MprisMetadata {
                    track_id: NO_TRACK_PATH.into(),
                    ..Default::default()
                },
            }
        }
    }

    impl MprisState {
        pub fn apply_patch(&mut self, patch: MprisStateUpdate) -> StateChanges {
            let mut changes = StateChanges::default();
            if let Some(pos) = patch.position_sec {
                self.position_us = sec_to_us(pos);
            }
            if let Some(seek) = patch.seek_sec {
                let us = sec_to_us(seek);
                self.position_us = us;
                changes.seeked_us = Some(us);
            }
            if let Some(vol) = patch.volume {
                let next = volume_to_dbus(vol);
                if (self.volume - next).abs() > f64::EPSILON {
                    self.volume = next;
                    changes.volume = true;
                }
            }
            if let Some(status) = patch.playback_status {
                let next = normalize_playback_status(&status);
                if self.playback_status != next {
                    self.playback_status = next.into();
                    changes.playback_status = true;
                }
            }
            if let Some(rep) = patch.repeat {
                let next = normalize_loop_status(&rep);
                if self.loop_status != next {
                    self.loop_status = next.into();
                    changes.loop_status = true;
                }
            }
            if let Some(shuf) = patch.shuffle {
                if self.shuffle != shuf {
                    self.shuffle = shuf;
                    changes.shuffle = true;
                }
            }
            if let Some(song) = patch.song {
                let next = extract_metadata(&song, patch.image_url.as_deref());
                if self.metadata != next {
                    self.metadata = next;
                    changes.metadata = true;
                }
            } else if let Some(url) = patch.image_url {
                let next = (!url.trim().is_empty()).then_some(url);
                if self.metadata.art_url != next {
                    self.metadata.art_url = next;
                    changes.metadata = true;
                }
            }
            if let Some(lyrics) = patch.lyrics {
                let next = (!lyrics.is_empty()).then_some(lyrics);
                if self.metadata.lyrics != next {
                    self.metadata.lyrics = next;
                    changes.metadata = true;
                }
            }
            changes
        }
    }

    pub fn normalize_playback_status(raw: &str) -> &'static str {
        match raw.trim().to_ascii_lowercase().as_str() {
            "playing" => "Playing",
            "paused" => "Paused",
            _ => "Stopped",
        }
    }

    pub fn normalize_loop_status(raw: &str) -> &'static str {
        match raw.trim().to_ascii_lowercase().as_str() {
            "track" | "one" => "Track",
            "playlist" | "all" => "Playlist",
            _ => "None",
        }
    }

    pub fn sec_to_us(sec: f64) -> i64 {
        if !sec.is_finite() || sec <= 0.0 {
            0
        } else {
            (sec * 1_000_000.0).round() as i64
        }
    }

    pub fn us_to_sec(us: i64) -> f64 {
        (us as f64) / 1_000_000.0
    }

    pub fn volume_to_dbus(percent: f64) -> f64 {
        if !percent.is_finite() {
            1.0
        } else {
            (percent / 100.0).clamp(0.0, 1.0)
        }
    }

    pub fn volume_from_dbus(dbus_vol: f64) -> i32 {
        if !dbus_vol.is_finite() {
            100
        } else {
            (dbus_vol.clamp(0.0, 1.0) * 100.0).round() as i32
        }
    }

    pub fn sanitize_track_id(raw: Option<&str>) -> String {
        let Some(id) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
            return NO_TRACK_PATH.into();
        };
        let sanitized: String = id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        format!("/org/mpris/MediaPlayer2/Track/{sanitized}")
    }

    pub fn extract_metadata(song: &Value, image_url: Option<&str>) -> MprisMetadata {
        if song.is_null() {
            return MprisMetadata {
                track_id: NO_TRACK_PATH.into(),
                ..Default::default()
            };
        }
        let track_id = sanitize_track_id(song.get("id").and_then(Value::as_str));
        let length_us = song
            .get("duration")
            .and_then(Value::as_f64)
            .filter(|d| d.is_finite() && *d > 0.0)
            .map(|ms| (ms * 1_000.0).round() as i64)
            .unwrap_or(0);
        let title = non_empty_str(song.get("name").or_else(|| song.get("title")));
        let album = non_empty_str(song.get("album"));
        let artists = extract_artists(song);
        let art_url = image_url
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .or_else(|| non_empty_str(song.get("imageUrl")));
        MprisMetadata {
            track_id,
            length_us,
            art_url,
            title,
            artists,
            album,
            lyrics: None,
        }
    }

    fn non_empty_str(val: Option<&Value>) -> Option<String> {
        val.and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    }

    fn extract_artists(song: &Value) -> Vec<String> {
        if let Some(arr) = song.get("artists").and_then(Value::as_array) {
            let names: Vec<String> = arr
                .iter()
                .filter_map(|item| {
                    item.as_str()
                        .or_else(|| item.get("name").and_then(Value::as_str))
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                })
                .collect();
            if !names.is_empty() {
                return names;
            }
        }
        non_empty_str(song.get("artistName")).into_iter().collect()
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::state::{
        normalize_loop_status, us_to_sec, volume_from_dbus, MprisMetadata, MprisState,
        StateChanges, NO_TRACK_PATH,
    };
    use super::{MprisAction, MprisStateUpdate};
    use parking_lot::Mutex;
    use std::collections::HashMap;
    use std::sync::Arc;
    use zbus::object_server::SignalEmitter;
    use zbus::zvariant::{ObjectPath, OwnedValue, Str, Value as ZValue};

    const MPRIS_BUS_NAME: &str = "org.mpris.MediaPlayer2.Hibiki";
    const MPRIS_OBJECT_PATH: &str = "/org/mpris/MediaPlayer2";

    type ActionCallback = Arc<dyn Fn(MprisAction) + Send + Sync>;

    struct RootIface {
        on_action: ActionCallback,
    }

    #[zbus::interface(name = "org.mpris.MediaPlayer2")]
    impl RootIface {
        fn raise(&self) {
            (self.on_action)(MprisAction::Raise);
        }

        fn quit(&self) {
            (self.on_action)(MprisAction::Quit);
        }

        #[zbus(property)]
        fn can_quit(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn can_raise(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn has_track_list(&self) -> bool {
            false
        }

        #[zbus(property)]
        fn identity(&self) -> &'static str {
            "Hibiki"
        }

        #[zbus(property)]
        fn desktop_entry(&self) -> &'static str {
            "hibiki"
        }

        #[zbus(property)]
        fn supported_uri_schemes(&self) -> Vec<String> {
            Vec::new()
        }

        #[zbus(property)]
        fn supported_mime_types(&self) -> Vec<String> {
            Vec::new()
        }
    }

    struct PlayerIface {
        state: Arc<Mutex<MprisState>>,
        on_action: ActionCallback,
    }

    #[zbus::interface(name = "org.mpris.MediaPlayer2.Player")]
    impl PlayerIface {
        fn play(&self) {
            (self.on_action)(MprisAction::Play);
        }

        fn pause(&self) {
            (self.on_action)(MprisAction::Pause);
        }

        fn play_pause(&self) {
            (self.on_action)(MprisAction::PlayPause);
        }

        fn stop(&self) {
            (self.on_action)(MprisAction::Stop);
        }

        fn next(&self) {
            (self.on_action)(MprisAction::Next);
        }

        fn previous(&self) {
            (self.on_action)(MprisAction::Previous);
        }

        fn seek(&self, offset: i64) {
            (self.on_action)(MprisAction::Seek {
                offset: us_to_sec(offset),
            });
        }

        fn set_position(&self, _track_id: ObjectPath<'_>, position: i64) {
            (self.on_action)(MprisAction::Position {
                position: us_to_sec(position.max(0)),
            });
        }

        #[zbus(property)]
        fn playback_status(&self) -> String {
            self.state.lock().playback_status.clone()
        }

        #[zbus(property)]
        fn loop_status(&self) -> String {
            self.state.lock().loop_status.clone()
        }

        #[zbus(property)]
        fn set_loop_status(&self, status: String) {
            let repeat = normalize_loop_status(&status).to_string();
            (self.on_action)(MprisAction::Repeat { repeat });
        }

        #[zbus(property)]
        fn shuffle(&self) -> bool {
            self.state.lock().shuffle
        }

        #[zbus(property)]
        fn set_shuffle(&self, shuffle: bool) {
            (self.on_action)(MprisAction::Shuffle { shuffle });
        }

        #[zbus(property)]
        fn volume(&self) -> f64 {
            self.state.lock().volume
        }

        #[zbus(property)]
        fn set_volume(&self, volume: f64) {
            (self.on_action)(MprisAction::Volume {
                volume: volume_from_dbus(volume),
            });
        }

        #[zbus(property)]
        fn position(&self) -> i64 {
            self.state.lock().position_us
        }

        #[zbus(property)]
        fn rate(&self) -> f64 {
            1.0
        }

        #[zbus(property)]
        fn minimum_rate(&self) -> f64 {
            1.0
        }

        #[zbus(property)]
        fn maximum_rate(&self) -> f64 {
            1.0
        }

        #[zbus(property)]
        fn can_go_next(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn can_go_previous(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn can_play(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn can_pause(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn can_seek(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn can_control(&self) -> bool {
            true
        }

        #[zbus(property)]
        fn metadata(&self) -> HashMap<String, OwnedValue> {
            metadata_to_dbus(&self.state.lock().metadata)
        }

        #[zbus(signal)]
        async fn seeked(emitter: &SignalEmitter<'_>, position: i64) -> zbus::Result<()>;
    }

    fn metadata_to_dbus(meta: &MprisMetadata) -> HashMap<String, OwnedValue> {
        let mut map = HashMap::new();
        let path = ObjectPath::try_from(meta.track_id.as_str())
            .unwrap_or_else(|_| ObjectPath::from_static_str_unchecked(NO_TRACK_PATH));
        map.insert("mpris:trackid".into(), OwnedValue::from(path));
        if meta.length_us > 0 {
            map.insert("mpris:length".into(), OwnedValue::from(meta.length_us));
        }
        if let Some(url) = &meta.art_url {
            map.insert(
                "mpris:artUrl".into(),
                OwnedValue::from(Str::from(url.as_str())),
            );
        }
        if let Some(title) = &meta.title {
            map.insert(
                "xesam:title".into(),
                OwnedValue::from(Str::from(title.as_str())),
            );
        }
        if !meta.artists.is_empty() {
            if let Ok(val) = OwnedValue::try_from(ZValue::from(meta.artists.clone())) {
                map.insert("xesam:artist".into(), val);
            }
        }
        if let Some(album) = &meta.album {
            map.insert(
                "xesam:album".into(),
                OwnedValue::from(Str::from(album.as_str())),
            );
        }
        if let Some(lyrics) = &meta.lyrics {
            map.insert(
                "xesam:asText".into(),
                OwnedValue::from(Str::from(lyrics.as_str())),
            );
        }
        map
    }

    async fn emit_changes(conn: zbus::Connection, changes: StateChanges) {
        let Ok(iface) = conn
            .object_server()
            .interface::<_, PlayerIface>(MPRIS_OBJECT_PATH)
            .await
        else {
            return;
        };
        let player = iface.get().await;
        let emitter = iface.signal_emitter();
        if changes.playback_status {
            let _ = player.playback_status_changed(emitter).await;
        }
        if changes.loop_status {
            let _ = player.loop_status_changed(emitter).await;
        }
        if changes.shuffle {
            let _ = player.shuffle_changed(emitter).await;
        }
        if changes.volume {
            let _ = player.volume_changed(emitter).await;
        }
        if changes.metadata {
            let _ = player.metadata_changed(emitter).await;
        }
        if let Some(pos_us) = changes.seeked_us {
            let _ = PlayerIface::seeked(emitter, pos_us).await;
        }
    }

    pub struct MprisService {
        state: Arc<Mutex<MprisState>>,
        conn: Option<zbus::Connection>,
        rt: Option<tokio::runtime::Handle>,
    }

    impl MprisService {
        pub async fn start(on_action: ActionCallback) -> Self {
            let state = Arc::new(Mutex::new(MprisState::default()));
            let rt = tokio::runtime::Handle::try_current().ok();
            let conn = match zbus::Connection::session().await {
                Ok(c) => {
                    let root = RootIface {
                        on_action: Arc::clone(&on_action),
                    };
                    let player = PlayerIface {
                        state: Arc::clone(&state),
                        on_action,
                    };
                    let _ = c.object_server().at(MPRIS_OBJECT_PATH, root).await;
                    let _ = c.object_server().at(MPRIS_OBJECT_PATH, player).await;
                    let _ = c.request_name(MPRIS_BUS_NAME).await;
                    Some(c)
                }
                Err(_) => None,
            };
            Self { state, conn, rt }
        }

        pub fn update(&self, patch: MprisStateUpdate) {
            let changes = self.state.lock().apply_patch(patch);
            if !changes.any() {
                return;
            }
            if let (Some(conn), Some(rt)) = (self.conn.clone(), self.rt.as_ref()) {
                rt.spawn(emit_changes(conn, changes));
            }
        }
    }
}

#[cfg(not(target_os = "linux"))]
mod imp {
    use super::{MprisAction, MprisStateUpdate};
    use std::sync::Arc;

    pub struct MprisService;

    impl MprisService {
        pub async fn start(_on_action: Arc<dyn Fn(MprisAction) + Send + Sync>) -> Self {
            Self
        }

        pub fn update(&self, _patch: MprisStateUpdate) {}
    }
}

pub use imp::MprisService;

#[cfg(test)]
mod tests {
    use super::state::{
        extract_metadata, normalize_loop_status, normalize_playback_status, sanitize_track_id,
        sec_to_us, us_to_sec, volume_from_dbus, volume_to_dbus, MprisState, NO_TRACK_PATH,
    };
    use super::MprisStateUpdate;
    use serde_json::json;

    #[test]
    fn maps_song_metadata_and_units() {
        let song = json!({
            "id": "track-42/a:b",
            "name": "Blue Bird",
            "album": "Best Hits",
            "duration": 215_500,
            "artists": [{ "name": "Ikimonogakari" }, { "name": "Guest" }],
        });
        let meta = extract_metadata(&song, Some("https://example.com/art.jpg"));
        assert_eq!(meta.track_id, "/org/mpris/MediaPlayer2/Track/track_42_a_b");
        assert_eq!(meta.length_us, 215_500_000);
        assert_eq!(meta.title.as_deref(), Some("Blue Bird"));
        assert_eq!(meta.album.as_deref(), Some("Best Hits"));
        assert_eq!(meta.artists, vec!["Ikimonogakari", "Guest"]);
        assert_eq!(meta.art_url.as_deref(), Some("https://example.com/art.jpg"));
    }

    #[test]
    fn handles_null_song_and_artist_name_fallback() {
        let empty = extract_metadata(&serde_json::Value::Null, None);
        assert_eq!(empty.track_id, NO_TRACK_PATH);
        assert_eq!(empty.length_us, 0);
        assert!(empty.title.is_none());

        let fallback = extract_metadata(
            &json!({ "id": "1", "artistName": "Solo Artist", "duration": 0 }),
            None,
        );
        assert_eq!(fallback.artists, vec!["Solo Artist"]);
        assert_eq!(sanitize_track_id(Some("  ")), NO_TRACK_PATH);
    }

    #[test]
    fn applies_state_patches_and_tracks_changes() {
        let mut st = MprisState::default();
        let c1 = st.apply_patch(MprisStateUpdate {
            playback_status: Some("playing".into()),
            repeat: Some("one".into()),
            shuffle: Some(true),
            volume: Some(75.0),
            position_sec: Some(12.5),
            seek_sec: Some(30.0),
            lyrics: Some("[00:01.00]Hello".into()),
            song: Some(json!({ "id": "s1", "name": "Song", "duration": 60_000 })),
            image_url: Some("file:///tmp/cover.png".into()),
        });
        assert!(c1.playback_status && c1.loop_status && c1.shuffle && c1.volume && c1.metadata);
        assert_eq!(c1.seeked_us, Some(30_000_000));
        assert_eq!(st.playback_status, "Playing");
        assert_eq!(st.loop_status, "Track");
        assert_eq!(st.volume, 0.75);
        assert_eq!(st.position_us, 30_000_000);

        let c2 = st.apply_patch(MprisStateUpdate {
            playback_status: Some("Playing".into()),
            repeat: Some("Track".into()),
            shuffle: Some(true),
            volume: Some(75.0),
            ..Default::default()
        });
        assert!(!c2.any());
    }

    #[test]
    fn normalizes_status_volume_and_time_conversions() {
        assert_eq!(normalize_playback_status("PAUSED"), "Paused");
        assert_eq!(normalize_playback_status("unknown"), "Stopped");
        assert_eq!(normalize_loop_status("all"), "Playlist");
        assert_eq!(normalize_loop_status("none"), "None");
        assert_eq!(sec_to_us(-5.0), 0);
        assert_eq!(sec_to_us(1.25), 1_250_000);
        assert!((us_to_sec(2_500_000) - 2.5).abs() < f64::EPSILON);
        assert_eq!(volume_to_dbus(150.0), 1.0);
        assert_eq!(volume_from_dbus(0.42), 42);
    }
}

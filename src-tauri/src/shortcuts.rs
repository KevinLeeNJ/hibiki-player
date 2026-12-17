use crate::backend::BackendHost;
use parking_lot::Mutex;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBindingEntry {
    #[serde(default)]
    pub allow_global: bool,
    #[serde(default)]
    pub hotkey: String,
    #[serde(default)]
    pub is_global: bool,
}

#[derive(Default)]
pub struct ShortcutManager {
    registered: Mutex<Vec<String>>,
    media_keys_active: Mutex<bool>,
}

impl ShortcutManager {
    pub fn apply_global_shortcuts(
        &self,
        app: &AppHandle,
        backend: &Arc<BackendHost>,
        bindings: HashMap<String, HotkeyBindingEntry>,
    ) {
        self.unregister_all(app);

        for (action_name, entry) in bindings {
            if !entry.allow_global || !entry.is_global || entry.hotkey.trim().is_empty() {
                continue;
            }
            let Some((channel, payload)) = action_to_event(&action_name) else {
                continue;
            };
            let accelerator = hotkey_to_tauri_shortcut(&entry.hotkey);
            self.register_one(app, accelerator, channel, payload);
        }

        let media_enabled = backend
            .settings_store()
            .and_then(|s| s.get("global_media_hotkeys"))
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        if media_enabled {
            self.enable_media_keys(app, backend);
        }
    }

    pub fn enable_media_keys(&self, app: &AppHandle, backend: &Arc<BackendHost>) {
        let mut active = self.media_keys_active.lock();
        if *active {
            return;
        }
        let enable_media_session = backend
            .settings_store()
            .and_then(|s| s.get("mediaSession"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let playback_type = backend
            .settings_store()
            .and_then(|s| s.get("playbackType"))
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_else(|| "web".to_string());
        let uses_native_session = (cfg!(target_os = "windows") || cfg!(target_os = "macos"))
            && enable_media_session
            && (playback_type == "local" || playback_type == "web");
        if uses_native_session {
            return;
        }

        let media_bindings = [
            ("MediaPlayPause", "renderer-player-play-pause"),
            ("MediaStop", "renderer-player-stop"),
            ("MediaTrackNext", "renderer-player-next"),
            ("MediaTrackPrevious", "renderer-player-previous"),
        ];
        for (shortcut, event) in media_bindings {
            self.register_one(app, shortcut.to_string(), event, None);
        }
        *active = true;
    }

    pub fn disable_media_keys(&self, app: &AppHandle) {
        let mut active = self.media_keys_active.lock();
        if !*active {
            return;
        }
        let gs = app.global_shortcut();
        for shortcut in [
            "MediaPlayPause",
            "MediaStop",
            "MediaTrackNext",
            "MediaTrackPrevious",
        ] {
            let _ = gs.unregister(shortcut);
        }
        self.registered.lock().retain(|s| {
            !matches!(
                s.as_str(),
                "MediaPlayPause" | "MediaStop" | "MediaTrackNext" | "MediaTrackPrevious"
            )
        });
        *active = false;
    }

    pub fn unregister_all(&self, app: &AppHandle) {
        let _ = app.global_shortcut().unregister_all();
        self.registered.lock().clear();
        *self.media_keys_active.lock() = false;
    }

    fn register_one(
        &self,
        app: &AppHandle,
        shortcut: String,
        channel: &'static str,
        payload: Option<&'static str>,
    ) {
        let app_handle = app.clone();
        let res =
            app.global_shortcut()
                .on_shortcut(shortcut.as_str(), move |_app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Some(action) = payload {
                            let _ = app_handle.emit(channel, action);
                        } else {
                            let _ = app_handle.emit(channel, ());
                        }
                    }
                });
        if res.is_ok() {
            self.registered.lock().push(shortcut);
        }
    }
}

pub fn action_to_event(action: &str) -> Option<(&'static str, Option<&'static str>)> {
    match action {
        "favoriteCurrentAdd" => Some(("renderer-hotkey-action", Some("favoriteCurrentAdd"))),
        "favoriteCurrentRemove" => Some(("renderer-hotkey-action", Some("favoriteCurrentRemove"))),
        "favoriteCurrentToggle" => Some(("renderer-hotkey-action", Some("favoriteCurrentToggle"))),
        "favoritePreviousAdd" => Some(("renderer-hotkey-action", Some("favoritePreviousAdd"))),
        "favoritePreviousRemove" => {
            Some(("renderer-hotkey-action", Some("favoritePreviousRemove")))
        }
        "favoritePreviousToggle" => {
            Some(("renderer-hotkey-action", Some("favoritePreviousToggle")))
        }
        "rate0" => Some(("renderer-hotkey-action", Some("rate0"))),
        "rate1" => Some(("renderer-hotkey-action", Some("rate1"))),
        "rate2" => Some(("renderer-hotkey-action", Some("rate2"))),
        "rate3" => Some(("renderer-hotkey-action", Some("rate3"))),
        "rate4" => Some(("renderer-hotkey-action", Some("rate4"))),
        "rate5" => Some(("renderer-hotkey-action", Some("rate5"))),
        "volumeMute" => Some(("renderer-player-volume-mute", None)),
        "next" => Some(("renderer-player-next", None)),
        "nextAlbum" => Some(("renderer-player-next-album", None)),
        "pause" => Some(("renderer-player-pause", None)),
        "play" => Some(("renderer-player-play", None)),
        "playPause" => Some(("renderer-player-play-pause", None)),
        "previous" => Some(("renderer-player-previous", None)),
        "previousAlbum" => Some(("renderer-player-previous-album", None)),
        "toggleShuffle" => Some(("renderer-player-toggle-shuffle", None)),
        "skipBackward" => Some(("renderer-player-skip-backward", None)),
        "skipForward" => Some(("renderer-player-skip-forward", None)),
        "stop" => Some(("renderer-player-stop", None)),
        "toggleRepeat" => Some(("renderer-player-toggle-repeat", None)),
        "volumeDown" => Some(("renderer-player-volume-down", None)),
        "volumeUp" => Some(("renderer-player-volume-up", None)),
        _ => None,
    }
}

pub fn hotkey_to_tauri_shortcut(hotkey: &str) -> String {
    let mut parts = Vec::new();
    for raw in hotkey.split('+') {
        let token = raw.trim();
        let lower = token.to_ascii_lowercase();
        let mapped = match lower.as_str() {
            "mod" => "CommandOrControl",
            "ctrl" | "control" => "Control",
            "shift" => "Shift",
            "alt" | "option" => "Alt",
            "meta" | "cmd" | "super" => "Super",
            "arrowdown" => "ArrowDown",
            "arrowleft" => "ArrowLeft",
            "arrowright" => "ArrowRight",
            "arrowup" => "ArrowUp",
            "space" | " " => "Space",
            "numpadadd" => "NumpadAdd",
            "numpaddecimal" => "NumpadDecimal",
            "numpaddivide" => "NumpadDivide",
            "numpadenter" => "NumpadEnter",
            "numpadmultiply" => "NumpadMultiply",
            "numpadsubtract" => "NumpadSubtract",
            _ => token,
        };
        if !mapped.is_empty() {
            parts.push(mapped.to_string());
        }
    }
    parts.join("+")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_frontend_hotkeys_to_tauri_shortcuts() {
        assert_eq!(
            hotkey_to_tauri_shortcut("mod+shift+arrowright"),
            "CommandOrControl+Shift+ArrowRight"
        );
        assert_eq!(hotkey_to_tauri_shortcut("alt+space"), "Alt+Space");
        assert_eq!(
            action_to_event("playPause"),
            Some(("renderer-player-play-pause", None))
        );
        assert_eq!(
            action_to_event("favoriteCurrentToggle"),
            Some(("renderer-hotkey-action", Some("favoriteCurrentToggle")))
        );
    }
}

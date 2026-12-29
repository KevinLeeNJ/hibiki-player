use crate::paths::AppPaths;
use crate::tray_menu::show_main_window;
use crate::webview_suspend::emit_to_main;
use music_audio_engine::model::RawVisualizerSamples;
use music_desktop_core::events::BackendEvent;
use music_desktop_core::media_session;
use music_desktop_core::memory_pressure::{MemoryPressureLevel, MemoryPressureMonitor};
use music_desktop_core::protocol::Session;
use music_desktop_services::cover_cache::{CoverArtCache, ProxyConfig, RouteChoice};
use music_desktop_services::settings::SettingsStore;
use music_local_store::Store;
use parking_lot::{Mutex, RwLock};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tokio::sync::oneshot;

enum HostMessage {
    Request {
        method: String,
        params: Option<Value>,
        reply: oneshot::Sender<Result<Value, String>>,
    },
    ReadVisualizerRaw {
        reply: oneshot::Sender<Result<Option<RawVisualizerSamples>, String>>,
    },
    SyncHandles {
        reply: mpsc::Sender<()>,
    },
    ServiceEvent(BackendEvent),
    MediaAction(media_session::Action),
    MemoryPressure(MemoryPressureLevel),
    Shutdown,
}

type SharedStoreSlot = Arc<RwLock<Option<Arc<Mutex<Option<Store>>>>>>;

pub struct BackendHost {
    tx: mpsc::Sender<HostMessage>,
    shutdown_started: AtomicBool,
    cover_cache: Arc<RwLock<Option<Arc<CoverArtCache>>>>,
    settings_store: Arc<RwLock<Option<Arc<SettingsStore>>>>,
    local_store: SharedStoreSlot,
    _memory_pressure: Option<MemoryPressureMonitor>,
}

impl BackendHost {
    pub fn start(app: AppHandle, paths: &AppPaths) -> Result<Arc<Self>, String> {
        #[cfg(target_os = "windows")]
        music_desktop_core::media_session::register_process_identity();

        let (tx, rx) = mpsc::channel::<HostMessage>();
        let cover_cache = Arc::new(RwLock::new(None));
        let settings_store = Arc::new(RwLock::new(None));
        let local_store = Arc::new(RwLock::new(None));

        let pressure_tx = tx.clone();
        let memory_pressure = MemoryPressureMonitor::start(move |level| {
            let _ = pressure_tx.send(HostMessage::MemoryPressure(level));
        });

        let media_tx = spawn_media_forwarder(tx.clone())?;
        let svc_tx = tx.clone();
        let event_sender = Arc::new(move |ev: BackendEvent| {
            let _ = svc_tx.send(HostMessage::ServiceEvent(ev));
        });

        let host_cover = cover_cache.clone();
        let host_settings = settings_store.clone();
        let host_store = local_store.clone();

        thread::Builder::new()
            .name("desktop-core-host".into())
            .spawn(move || {
                run_session_loop(
                    app,
                    rx,
                    media_tx,
                    event_sender,
                    host_cover,
                    host_settings,
                    host_store,
                );
            })
            .map_err(|e| format!("Failed to spawn desktop-core host thread: {e}"))?;

        let host = Arc::new(Self {
            tx,
            shutdown_started: AtomicBool::new(false),
            cover_cache,
            settings_store,
            local_store,
            _memory_pressure: memory_pressure,
        });

        host.initialize_defaults(paths)?;
        Ok(host)
    }

    fn initialize_defaults(&self, paths: &AppPaths) -> Result<(), String> {
        let _ = self.request_blocking("storeOpen", Some(json!({ "path": paths.db_path })))?;
        let _ = self.request_blocking(
            "settingsInit",
            Some(json!({
                "storeDir": paths.user_data_dir,
                "defaults": default_settings_map(),
            })),
        )?;
        self.sync_handles();

        if let Some(settings) = self.settings_store() {
            let native_platform = default_frame_platform();
            let current = settings
                .get("window_window_bar_style")
                .and_then(|v| v.as_str().map(str::to_string));
            if current.as_deref() != Some(native_platform) {
                let _ = settings.set(
                    "window_window_bar_style",
                    Value::String(native_platform.to_string()),
                );
            }
        }

        let ignore_ssl = self
            .settings_store()
            .and_then(|s| s.get("ignore_ssl"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let max_cache_mb = self
            .settings_store()
            .and_then(|s| s.get("cover_cache_max_mb"))
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
            })
            .unwrap_or(512)
            .clamp(64, 10_240);
        if paths.legacy_cover_cache_dir.is_dir() {
            let _ = std::fs::remove_dir_all(&paths.legacy_cover_cache_dir);
        }
        music_audio_engine::set_ignore_ssl(ignore_ssl);
        let (proxy_cfg, origin_routes) = read_network_settings(self.settings_store().as_deref());
        music_audio_engine::set_proxy_config(proxy_cfg.enabled, proxy_cfg.url.clone());
        let _ = self.request_blocking(
            "coverArtConfigure",
            Some(json!({
                "cacheDir": paths.user_data_dir,
                "dbPath": paths.cover_cache_db_path,
                "ignoreSsl": ignore_ssl,
                "maxDiskBytes": max_cache_mb * 1024 * 1024,
                "proxyEnabled": proxy_cfg.enabled,
                "proxyUrl": proxy_cfg.url,
                "originRoutes": origin_routes,
            })),
        )?;
        self.sync_handles();

        let _ = self.request_blocking(
            "customThemesInit",
            Some(json!({ "themesDir": paths.themes_dir })),
        );

        #[cfg(target_os = "linux")]
        {
            let _ = self.request_blocking("mprisInit", None);
        }

        Ok(())
    }

    pub fn sync_handles(&self) {
        let (reply_tx, reply_rx) = mpsc::channel();
        if self
            .tx
            .send(HostMessage::SyncHandles { reply: reply_tx })
            .is_ok()
        {
            let _ = reply_rx.recv();
        }
    }

    pub async fn reconfigure_cover_cache(
        &self,
        cache_dir: &std::path::Path,
        db_path: &std::path::Path,
        ignore_ssl: bool,
    ) -> Result<(), String> {
        let max_cache_mb = self
            .settings_store()
            .and_then(|s| s.get("cover_cache_max_mb"))
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
            })
            .unwrap_or(512)
            .clamp(64, 10_240);
        let (proxy_cfg, origin_routes) = read_network_settings(self.settings_store().as_deref());
        let _ = self
            .request(
                "coverArtConfigure",
                Some(json!({
                    "cacheDir": cache_dir,
                    "dbPath": db_path,
                    "ignoreSsl": ignore_ssl,
                    "maxDiskBytes": max_cache_mb * 1024 * 1024,
                    "proxyEnabled": proxy_cfg.enabled,
                    "proxyUrl": proxy_cfg.url,
                    "originRoutes": origin_routes,
                })),
            )
            .await?;
        self.sync_handles();
        Ok(())
    }

    pub async fn request(&self, method: &str, params: Option<Value>) -> Result<Value, String> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(HostMessage::Request {
                method: method.to_string(),
                params,
                reply: reply_tx,
            })
            .map_err(|_| "Desktop backend host stopped".to_string())?;
        reply_rx
            .await
            .map_err(|_| "Desktop backend host dropped reply".to_string())?
    }

    pub fn request_blocking(&self, method: &str, params: Option<Value>) -> Result<Value, String> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(HostMessage::Request {
                method: method.to_string(),
                params,
                reply: reply_tx,
            })
            .map_err(|_| "Desktop backend host stopped".to_string())?;
        reply_rx
            .blocking_recv()
            .map_err(|_| "Desktop backend host dropped reply".to_string())?
    }

    pub async fn read_visualizer_samples_raw(
        &self,
    ) -> Result<Option<RawVisualizerSamples>, String> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(HostMessage::ReadVisualizerRaw { reply: reply_tx })
            .map_err(|_| "Desktop backend host stopped".to_string())?;
        tokio::time::timeout(Duration::from_millis(500), reply_rx)
            .await
            .map_err(|_| "Visualizer sample read timed out".to_string())?
            .map_err(|_| "Desktop backend host dropped visualizer reply".to_string())?
    }

    pub fn cover_cache(&self) -> Option<Arc<CoverArtCache>> {
        self.cover_cache.read().clone()
    }

    pub fn settings_store(&self) -> Option<Arc<SettingsStore>> {
        self.settings_store.read().clone()
    }

    pub fn shared_store(&self) -> Option<Arc<Mutex<Option<Store>>>> {
        self.local_store.read().clone()
    }

    pub fn shutdown(&self) {
        if self.shutdown_started.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = self.request_blocking("shutdown", None);
        let _ = self.tx.send(HostMessage::Shutdown);
        #[cfg(target_os = "macos")]
        music_desktop_core::media_session::shutdown_main_thread();
    }
}

fn run_session_loop(
    app: AppHandle,
    rx: mpsc::Receiver<HostMessage>,
    media_tx: mpsc::Sender<media_session::Action>,
    event_sender: Arc<dyn Fn(BackendEvent) + Send + Sync>,
    cover_cache: Arc<RwLock<Option<Arc<CoverArtCache>>>>,
    settings_store: Arc<RwLock<Option<Arc<SettingsStore>>>>,
    local_store: SharedStoreSlot,
) {
    let mut session = Session::with_senders(media_tx, event_sender);
    *local_store.write() = Some(session.shared_store());
    let mut next_audio_poll: Option<Instant> = None;

    loop {
        let message = match session.audio_poll_interval() {
            Some(interval) => {
                let now = Instant::now();
                let deadline = resolve_poll_deadline(&mut next_audio_poll, interval, now);
                let wait = deadline.saturating_duration_since(now);
                if wait.is_zero() {
                    None
                } else {
                    match rx.recv_timeout(wait) {
                        Ok(msg) => Some(msg),
                        Err(RecvTimeoutError::Timeout) => None,
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
            }
            None => {
                next_audio_poll = None;
                match rx.recv() {
                    Ok(msg) => Some(msg),
                    Err(_) => break,
                }
            }
        };

        let mut polled = false;
        match message {
            Some(HostMessage::Request {
                method,
                params,
                reply,
            }) => {
                let shutdown = session.handle_call(&method, params, reply);
                for event in session.poll_audio_events() {
                    emit_backend_event(&app, &cover_cache, event);
                }
                polled = true;
                if shutdown {
                    break;
                }
            }
            Some(HostMessage::ReadVisualizerRaw { reply }) => {
                let _ = reply.send(session.visualizer_samples_raw());
            }
            Some(HostMessage::SyncHandles { reply }) => {
                *cover_cache.write() = session.cover_cache();
                *settings_store.write() = session.settings_store();
                let _ = reply.send(());
            }
            Some(HostMessage::ServiceEvent(event)) => {
                emit_backend_event(&app, &cover_cache, event);
            }
            Some(HostMessage::MediaAction(action)) => {
                emit_backend_event(
                    &app,
                    &cover_cache,
                    BackendEvent::MediaRemoteAction { action },
                );
            }
            Some(HostMessage::MemoryPressure(level)) => {
                emit_backend_event(&app, &cover_cache, BackendEvent::MemoryPressure { level });
            }
            Some(HostMessage::Shutdown) => break,
            None => {
                for event in session.poll_audio_events() {
                    emit_backend_event(&app, &cover_cache, event);
                }
                polled = true;
            }
        }

        if polled {
            next_audio_poll = session.audio_poll_interval().map(|d| Instant::now() + d);
        } else if next_audio_poll.is_some_and(|deadline| Instant::now() >= deadline) {
            for event in session.poll_audio_events() {
                emit_backend_event(&app, &cover_cache, event);
            }
            next_audio_poll = session.audio_poll_interval().map(|d| Instant::now() + d);
        }
    }
}

fn emit_backend_event(
    app: &AppHandle,
    cover_cache: &Arc<RwLock<Option<Arc<CoverArtCache>>>>,
    event: BackendEvent,
) {
    match event {
        BackendEvent::AudioStateChanged { .. } => {
            if let Ok(value) = serde_json::to_value(&event) {
                emit_to_main(app, "host-backend:audio-event", value, true);
            }
        }
        BackendEvent::PositionHeartbeat { .. } | BackendEvent::WaveformReady { .. } => {
            if let Ok(value) = serde_json::to_value(&event) {
                emit_to_main(app, "host-backend:audio-event", value, false);
            }
        }
        BackendEvent::MediaRemoteAction { action } => {
            if let Ok(value) = serde_json::to_value(&action) {
                emit_to_main(app, "host-backend:media-session-event", value, true);
            }
        }
        BackendEvent::MemoryPressure { level } => {
            if let Some(cache) = cover_cache.read().clone() {
                cache.clear_memory();
            }
            if let Ok(value) = serde_json::to_value(level) {
                emit_to_main(app, "host-backend:memory-pressure-event", value, false);
            }
        }
        BackendEvent::CustomCssUpdated {
            content,
            exists,
            path,
        } => {
            emit_to_main(
                app,
                "custom-css-updated",
                json!({ "content": content, "exists": exists, "path": path }),
                true,
            );
        }
        BackendEvent::CustomThemesUpdated { themes } => {
            if let Ok(value) = serde_json::to_value(&themes) {
                emit_to_main(app, "custom-themes-updated", value, true);
            }
        }
        BackendEvent::DlnaHostEvent { channel, payload } => {
            emit_to_main(app, &channel, payload.unwrap_or(Value::Null), true);
        }
        BackendEvent::MprisAction { action } => {
            dispatch_mpris_action(app, &action);
        }
    }
}

fn dispatch_mpris_action(app: &AppHandle, action: &Value) {
    let Some(kind) = action.get("action").and_then(Value::as_str) else {
        return;
    };
    match kind {
        "next" => emit_to_main(app, "renderer-player-next", Value::Null, true),
        "pause" => emit_to_main(app, "renderer-player-pause", Value::Null, true),
        "play" => emit_to_main(app, "renderer-player-play", Value::Null, true),
        "playPause" => emit_to_main(app, "renderer-player-play-pause", Value::Null, true),
        "previous" => emit_to_main(app, "renderer-player-previous", Value::Null, true),
        "stop" => emit_to_main(app, "renderer-player-stop", Value::Null, true),
        "position" => emit_to_main(
            app,
            "request-position",
            json!({ "position": action.get("position") }),
            true,
        ),
        "repeat" => emit_to_main(
            app,
            "mpris-request-toggle-repeat",
            json!({ "repeat": action.get("repeat") }),
            true,
        ),
        "seek" => emit_to_main(
            app,
            "request-seek",
            json!({ "offset": action.get("offset") }),
            true,
        ),
        "shuffle" => emit_to_main(
            app,
            "mpris-request-toggle-shuffle",
            json!({ "shuffle": action.get("shuffle") }),
            true,
        ),
        "volume" => emit_to_main(
            app,
            "request-volume",
            json!({ "volume": action.get("volume") }),
            true,
        ),
        "raise" => {
            show_main_window(app);
        }
        "quit" => {
            app.exit(0);
        }
        _ => {}
    }
}

fn spawn_media_forwarder(
    tx: mpsc::Sender<HostMessage>,
) -> Result<mpsc::Sender<media_session::Action>, String> {
    let (action_tx, action_rx) = mpsc::channel();
    thread::Builder::new()
        .name("tauri-media-action-fwd".into())
        .spawn(move || {
            while let Ok(action) = action_rx.recv() {
                if tx.send(HostMessage::MediaAction(action)).is_err() {
                    break;
                }
            }
        })
        .map_err(|e| format!("Failed to spawn media forwarder: {e}"))?;
    Ok(action_tx)
}

pub fn default_frame_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

pub fn read_network_settings(
    settings: Option<&SettingsStore>,
) -> (ProxyConfig, HashMap<String, RouteChoice>) {
    let Some(s) = settings else {
        return (ProxyConfig::default(), HashMap::new());
    };
    let enabled = s
        .get("network_proxy_enabled")
        .and_then(|v| v.as_bool().or_else(|| v.as_str().map(|x| x == "true")))
        .unwrap_or(false);
    let url = s
        .get("network_proxy_url")
        .and_then(|v| v.as_str().map(str::to_string));
    let routes = s
        .get("network_origin_routes")
        .and_then(|v| serde_json::from_value::<HashMap<String, RouteChoice>>(v).ok())
        .unwrap_or_default();
    (ProxyConfig::normalized(enabled, url), routes)
}

pub fn default_settings_map() -> Map<String, Value> {
    let defaults = json!({
        "disable_auto_updates": false,
        "global_media_hotkeys": true,
        "mediaSession": false,
        "network_proxy_enabled": false,
        "network_proxy_url": "",
        "playbackType": "web",
        "should_prompt_accessibility": true,
        "shown_accessibility_warning": false,
        "window_enable_tray": true,
        "window_exit_to_tray": false,
        "window_minimize_to_tray": false,
        "window_start_minimized": false,
        "window_window_bar_style": default_frame_platform(),
    });
    defaults.as_object().cloned().unwrap_or_default()
}

fn resolve_poll_deadline(
    next_poll: &mut Option<Instant>,
    interval: Duration,
    now: Instant,
) -> Instant {
    match *next_poll {
        Some(existing) if existing <= now + interval => existing,
        _ => {
            let target = now + interval;
            *next_poll = Some(target);
            target
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monotonic_poll_deadline_is_not_starved_by_high_frequency_messages() {
        let base = Instant::now();
        let interval = Duration::from_millis(100);
        let mut next_poll: Option<Instant> = None;

        // First call schedules deadline at base + 100ms.
        let d0 = resolve_poll_deadline(&mut next_poll, interval, base);
        assert_eq!(d0, base + interval);

        // Simulated 30ms high-frequency messages must NOT push the deadline forward.
        for step in [30u64, 60, 90] {
            let now = base + Duration::from_millis(step);
            let d = resolve_poll_deadline(&mut next_poll, interval, now);
            assert_eq!(d, d0);
            assert!(d.saturating_duration_since(now) <= Duration::from_millis(100 - step));
        }

        // At 105ms, wait time is zero so poll executes immediately despite incoming traffic.
        let past = base + Duration::from_millis(105);
        let d_past = resolve_poll_deadline(&mut next_poll, interval, past);
        assert!(d_past.saturating_duration_since(past).is_zero());

        // Shortening to a 20ms buffering interval pulls an existing 100ms deadline closer.
        let mut buffering_poll = Some(base + Duration::from_millis(100));
        let d_fast = resolve_poll_deadline(
            &mut buffering_poll,
            Duration::from_millis(20),
            base + Duration::from_millis(10),
        );
        assert_eq!(d_fast, base + Duration::from_millis(30));
    }
}

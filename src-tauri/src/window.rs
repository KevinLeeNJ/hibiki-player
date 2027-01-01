use crate::backend::default_frame_platform;
use crate::tray_menu::hide_main_window_to_tray;
use crate::window_bounds::{
    clamp_window_bounds_to_display, resolve_window_bounds, SavedWindowBounds, WindowRect,
};
use crate::AppState;
use music_desktop_services::settings::SettingsStore;
use serde_json::json;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::window::Color;
use tauri::{
    AppHandle, Manager, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct WindowChromeSpec {
    decorations: bool,
    mac_overlay_title_bar: bool,
}

fn resolve_window_chrome(platform: &str) -> WindowChromeSpec {
    match platform {
        "macos" => WindowChromeSpec {
            decorations: true,
            mac_overlay_title_bar: true,
        },
        "windows" => WindowChromeSpec {
            decorations: false,
            mac_overlay_title_bar: false,
        },
        _ => WindowChromeSpec {
            decorations: true,
            mac_overlay_title_bar: false,
        },
    }
}

pub fn create_main_window(
    app: &AppHandle,
    settings: Option<Arc<SettingsStore>>,
    first_launch: bool,
) -> Result<WebviewWindow, String> {
    let chrome = resolve_window_chrome(default_frame_platform());

    let saved_bounds = settings
        .as_ref()
        .and_then(|s| s.get("bounds"))
        .and_then(|v| serde_json::from_value::<SavedWindowBounds>(v).ok());
    let work_area = primary_work_area(app);
    let bounds = resolve_window_bounds(saved_bounds, work_area);

    let theme_str = settings
        .as_ref()
        .and_then(|s| s.get("theme"))
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_else(|| "dark".to_string());
    let is_light = theme_str.eq_ignore_ascii_case("light");
    let bg = if is_light {
        Color(255, 255, 255, 255)
    } else {
        Color(0, 0, 0, 255)
    };

    let nav_app = app.clone();
    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Hibiki")
        .decorations(chrome.decorations)
        .min_inner_size(480.0, 120.0)
        .inner_size(bounds.width, bounds.height)
        .background_color(bg)
        .visible(false)
        .on_navigation(move |url| {
            let scheme = url.scheme();
            let host = url.host_str().unwrap_or("");
            let is_app = scheme == "tauri"
                || scheme == "about"
                || scheme == "blob"
                || scheme == "data"
                || host == "tauri.localhost"
                || (!cfg!(feature = "custom-protocol")
                    && (host == "localhost" || host == "127.0.0.1"));
            if is_app {
                return true;
            }
            if (scheme == "http" || scheme == "https") && host != "localhost" && host != "127.0.0.1"
            {
                let _ = nav_app.opener().open_url(url.as_str(), None::<&str>);
            }
            false
        });

    if let (Some(x), Some(y)) = (bounds.x, bounds.y) {
        builder = builder.position(x, y);
    } else {
        builder = builder.center();
    }

    if let Some(theme) = parse_theme(&theme_str) {
        builder = builder.theme(Some(theme));
    }

    #[cfg(target_os = "macos")]
    if chrome.mac_overlay_title_bar {
        builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay);
    }

    #[cfg(debug_assertions)]
    if let Ok(script_path) = std::env::var("HIBIKI_PARITY_SCRIPT") {
        if let Ok(script) = std::fs::read_to_string(script_path.trim()) {
            builder = builder.initialization_script(&script);
        }
    }

    let window = builder
        .build()
        .map_err(|e| format!("Failed to create window: {e}"))?;

    attach_window_lifecycle(&window, app.clone());

    let start_minimized = settings
        .as_ref()
        .and_then(|s| s.get("window_start_minimized"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !first_launch || !start_minimized {
        let maximized = settings
            .as_ref()
            .and_then(|s| s.get("maximized"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let fullscreen = settings
            .as_ref()
            .and_then(|s| s.get("fullscreen"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if maximized {
            let _ = window.maximize();
        }
        if fullscreen {
            let _ = window.set_fullscreen(true);
        }
        let _ = window.show();
    }

    Ok(window)
}

fn attach_window_lifecycle(window: &WebviewWindow, app: AppHandle) {
    let win_ref = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            let exit_from_tray = app
                .try_state::<AppState>()
                .map(|s| s.exit_from_tray.load(Ordering::Acquire))
                .unwrap_or(false);
            let exit_to_tray = app
                .try_state::<AppState>()
                .and_then(|s| s.backend.settings_store())
                .and_then(|s| s.get("window_exit_to_tray"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let hide = !exit_from_tray && exit_to_tray;
            persist_window_state(&win_ref, &app, hide);
            if hide {
                api.prevent_close();
                hide_main_window_to_tray(&app);
            } else if let Some(state) = app.try_state::<AppState>() {
                state.backend.shutdown();
            }
        }
        WindowEvent::Resized(_) if win_ref.is_minimized().unwrap_or(false) => {
            let minimize_to_tray = app
                .try_state::<AppState>()
                .and_then(|s| s.backend.settings_store())
                .and_then(|s| s.get("window_minimize_to_tray"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if minimize_to_tray {
                hide_main_window_to_tray(&app);
            }
        }
        _ => {}
    });
}

fn persist_window_state(window: &WebviewWindow, app: &AppHandle, hide: bool) {
    let Some(settings) = app
        .try_state::<AppState>()
        .and_then(|s| s.backend.settings_store())
    else {
        return;
    };

    let mut changes = Vec::with_capacity(3);
    let scale = window.scale_factor().unwrap_or(1.0);
    if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
        let logical = WindowRect {
            x: pos.x as f64 / scale,
            y: pos.y as f64 / scale,
            width: size.width as f64 / scale,
            height: size.height as f64 / scale,
        };
        let work_area = monitor_work_area(window).unwrap_or_else(|| primary_work_area(app));
        let clamped = clamp_window_bounds_to_display(logical, work_area);
        changes.push(("bounds", json!(clamped)));
    }
    if let Ok(max) = window.is_maximized() {
        changes.push(("maximized", json!(max)));
    }
    if let Ok(fs) = window.is_fullscreen() {
        changes.push(("fullscreen", json!(fs)));
    }
    if changes.is_empty() {
        return;
    }
    settings.update_in_memory(changes);
    if hide {
        tauri::async_runtime::spawn_blocking(move || flush_settings(&settings));
    } else {
        flush_settings(&settings);
    }
}

pub(crate) fn flush_settings(settings: &SettingsStore) {
    if let Err(err) = settings.flush() {
        eprintln!("Could not save window settings: {err}");
    }
}

fn monitor_work_area(window: &WebviewWindow) -> Option<WindowRect> {
    let monitor = window.current_monitor().ok()??;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    Some(WindowRect {
        x: area.position.x as f64 / scale,
        y: area.position.y as f64 / scale,
        width: area.size.width as f64 / scale,
        height: area.size.height as f64 / scale,
    })
}

fn primary_work_area(app: &AppHandle) -> WindowRect {
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        return WindowRect {
            x: area.position.x as f64 / scale,
            y: area.position.y as f64 / scale,
            width: area.size.width as f64 / scale,
            height: area.size.height as f64 / scale,
        };
    }
    WindowRect {
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
    }
}

pub fn parse_theme(theme: &str) -> Option<Theme> {
    match theme.to_ascii_lowercase().as_str() {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_chrome_always_uses_os_native_style() {
        assert_eq!(
            resolve_window_chrome("macos"),
            WindowChromeSpec {
                decorations: true,
                mac_overlay_title_bar: true,
            }
        );
        assert_eq!(
            resolve_window_chrome("windows"),
            WindowChromeSpec {
                decorations: false,
                mac_overlay_title_bar: false,
            }
        );
        assert_eq!(
            resolve_window_chrome("linux"),
            WindowChromeSpec {
                decorations: true,
                mac_overlay_title_bar: false,
            }
        );
    }
}

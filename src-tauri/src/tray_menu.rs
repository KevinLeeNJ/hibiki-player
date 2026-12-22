use crate::paths::AppPaths;
use crate::AppState;
use serde_json::json;
use std::sync::atomic::Ordering;
use tauri::image::Image;
#[cfg(target_os = "macos")]
use tauri::menu::Submenu;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub fn show_main_window(app: &AppHandle) {
    crate::webview_suspend::show_main(app);
}

pub fn hide_main_window_to_tray(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_skip_taskbar(true);
        let _ = window.hide();
    }
    crate::webview_suspend::suspend_main_webview(app);
}

pub fn setup_tray(app: &AppHandle, paths: &AppPaths) -> Result<(), String> {
    let play_pause = MenuItem::with_id(app, "tray_play_pause", "Play/Pause", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let next = MenuItem::with_id(app, "tray_next", "Next Track", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let previous = MenuItem::with_id(app, "tray_previous", "Previous Track", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let stop = MenuItem::with_id(app, "tray_stop", "Stop", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let open = MenuItem::with_id(app, "tray_open", "Open main window", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let quit = MenuItem::with_id(app, "tray_quit", "Quit", true, None::<&str>)
        .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        app,
        &[&play_pause, &next, &previous, &stop, &sep, &open, &quit],
    )
    .map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("Hibiki")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"));

    if let Some(icon) = load_tray_icon(app, paths) {
        #[cfg(target_os = "macos")]
        {
            builder = builder.icon_templated(icon);
        }
        #[cfg(not(target_os = "macos"))]
        {
            builder = builder.icon(icon);
        }
    }

    builder
        .on_menu_event(|app, event| handle_menu_action(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if cfg!(target_os = "macos") {
                return;
            }
            match event {
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Down,
                    ..
                } => {
                    let app = tray.app_handle();
                    let visible = app
                        .get_webview_window("main")
                        .and_then(|w| w.is_visible().ok())
                        .unwrap_or(false);
                    if !visible {
                        crate::webview_suspend::prewarm_main_webview(app);
                    }
                }
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } => {
                    let app = tray.app_handle();
                    let minimize_to_tray = app
                        .try_state::<AppState>()
                        .and_then(|s| s.backend.settings_store())
                        .and_then(|s| s.get("window_minimize_to_tray"))
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    let visible = app
                        .get_webview_window("main")
                        .and_then(|w| w.is_visible().ok())
                        .unwrap_or(false);
                    if minimize_to_tray && visible {
                        hide_main_window_to_tray(app);
                    } else {
                        show_main_window(app);
                    }
                }
                _ => {}
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;

    Ok(())
}

fn load_tray_icon(app: &AppHandle, paths: &AppPaths) -> Option<Image<'static>> {
    let candidates: &[&str] = if cfg!(target_os = "macos") {
        &["icons/IconTemplate@2x.png", "icons/IconTemplate.png"]
    } else if cfg!(target_os = "windows") {
        &["icons/icon.ico"]
    } else {
        &["icons/icon.png"]
    };
    for rel in candidates {
        let disk_path = paths.assets_dir.join(rel);
        if let Ok(image) = Image::from_path(&disk_path) {
            return Some(image.to_owned());
        }
    }
    app.default_window_icon()
        .map(|img| Image::new_owned(img.rgba().to_vec(), img.width(), img.height()))
}

pub fn setup_app_menu(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let menu = build_macos_menu(app)?;
        app.set_menu(menu).map_err(|e| e.to_string())?;
        app.on_menu_event(|app, event| handle_menu_action(app, event.id().as_ref()));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn build_macos_menu(app: &AppHandle) -> Result<Menu<tauri::Wry>, String> {
    let settings = MenuItem::with_id(
        app,
        "menu_settings",
        "Settings...",
        true,
        Some("CmdOrCtrl+,"),
    )
    .map_err(|e| e.to_string())?;
    let release_notes = MenuItem::with_id(
        app,
        "menu_release_notes",
        "Release Notes",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let app_sub = Submenu::with_items(
        app,
        "Hibiki",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?,
            &settings,
            &release_notes,
            &PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::services(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::hide(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::hide_others(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::show_all(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::quit(app, None).map_err(|e| e.to_string())?,
        ],
    )
    .map_err(|e| e.to_string())?;

    let command_palette = MenuItem::with_id(
        app,
        "menu_command_palette",
        "Command Palette",
        true,
        Some("CmdOrCtrl+K"),
    )
    .map_err(|e| e.to_string())?;
    let manage_servers = MenuItem::with_id(
        app,
        "menu_manage_servers",
        "Manage Servers",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let create_playlist = MenuItem::with_id(
        app,
        "menu_create_playlist",
        "New Playlist",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let toggle_sidebar = MenuItem::with_id(
        app,
        "menu_toggle_sidebar",
        "Toggle Sidebar",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let toggle_private = MenuItem::with_id(
        app,
        "menu_toggle_private",
        "Toggle Private Mode",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;

    let file_sub = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &command_palette,
            &manage_servers,
            &create_playlist,
            &PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?,
            &toggle_sidebar,
            &toggle_private,
            &PredefinedMenuItem::close_window(app, None).map_err(|e| e.to_string())?,
        ],
    )
    .map_err(|e| e.to_string())?;

    // Required on macOS so AppKit routes Cmd+C/V/X/A/Z responder actions into WKWebView inputs.
    let edit_sub = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::redo(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::cut(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::copy(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::paste(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::select_all(app, None).map_err(|e| e.to_string())?,
        ],
    )
    .map_err(|e| e.to_string())?;

    let play_pause = MenuItem::with_id(app, "tray_play_pause", "Play/Pause", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let next = MenuItem::with_id(app, "tray_next", "Next Track", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let prev = MenuItem::with_id(app, "tray_previous", "Previous Track", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let stop = MenuItem::with_id(app, "tray_stop", "Stop", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let playback_sub =
        Submenu::with_items(app, "Playback", true, &[&play_pause, &next, &prev, &stop])
            .map_err(|e| e.to_string())?;

    let window_sub = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::maximize(app, None).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?,
            &PredefinedMenuItem::fullscreen(app, None).map_err(|e| e.to_string())?,
        ],
    )
    .map_err(|e| e.to_string())?;

    Menu::with_items(
        app,
        &[&app_sub, &file_sub, &edit_sub, &playback_sub, &window_sub],
    )
    .map_err(|e| e.to_string())
}

pub fn handle_menu_action(app: &AppHandle, id: &str) {
    match id {
        "tray_play_pause" => {
            crate::webview_suspend::emit_to_main(
                app,
                "renderer-player-play-pause",
                json!(null),
                true,
            );
        }
        "tray_next" => {
            crate::webview_suspend::emit_to_main(app, "renderer-player-next", json!(null), true);
        }
        "tray_previous" => {
            crate::webview_suspend::emit_to_main(
                app,
                "renderer-player-previous",
                json!(null),
                true,
            );
        }
        "tray_stop" => {
            crate::webview_suspend::emit_to_main(app, "renderer-player-stop", json!(null), true);
        }
        "tray_open" => show_main_window(app),
        "tray_quit" => {
            if let Some(state) = app.try_state::<AppState>() {
                state.exit_from_tray.store(true, Ordering::Release);
                state.backend.shutdown();
            }
            app.exit(0);
        }
        "menu_settings" => {
            let _ = app.emit("renderer-open-settings", ());
        }
        "menu_command_palette" => {
            let _ = app.emit("renderer-open-command-palette", ());
        }
        "menu_manage_servers" => {
            let _ = app.emit("renderer-open-manage-servers", ());
        }
        "menu_create_playlist" => {
            let _ = app.emit("renderer-open-create-playlist", ());
        }
        "menu_toggle_sidebar" => {
            let _ = app.emit("renderer-toggle-sidebar", ());
        }
        "menu_toggle_private" => {
            let _ = app.emit("renderer-toggle-private-mode", ());
        }
        "menu_release_notes" => {
            let _ = app.emit("renderer-open-release-notes", ());
        }
        _ => {}
    }
}

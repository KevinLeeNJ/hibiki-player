pub mod backend;
pub mod commands;
pub mod diagnostics;
pub mod paths;
pub mod power;
pub mod protocols;
pub mod proxy;
pub mod shortcuts;
pub mod tray_menu;
pub mod visualizer;
pub mod window;
pub mod window_bounds;

use backend::BackendHost;
use music_desktop_services::migration;
use paths::AppPaths;
use power::PowerBlocker;
use proxy::HttpProxyState;
use shortcuts::ShortcutManager;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::Manager;

pub struct AppState {
    pub paths: AppPaths,
    pub backend: Arc<BackendHost>,
    pub proxy: HttpProxyState,
    pub shortcuts: ShortcutManager,
    pub power: PowerBlocker,
    pub exit_from_tray: AtomicBool,
    pub local_visualizer_surface_visible: AtomicBool,
}

pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());

    // Preserve single-instance behavior in normal desktop sessions while allowing
    // isolated HIBIKI_USER_DATA_DIR verification runs alongside an open app.
    if !paths::is_isolated_profile() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray_menu::show_main_window(app);
        }));
    }

    builder
        .register_asynchronous_uri_scheme_protocol(
            protocols::COVER_SCHEME,
            |ctx, req, responder| {
                let state = ctx.app_handle().try_state::<AppState>();
                let cache = state.as_ref().and_then(|s| s.backend.cover_cache());
                let store = state.as_ref().and_then(|s| s.backend.shared_store());
                let method = req.method().as_str().to_string();
                let url = req.uri().to_string();
                tauri::async_runtime::spawn(async move {
                    let response =
                        protocols::build_cover_response(cache, store, &method, &url).await;
                    responder.respond(response);
                });
            },
        )
        .register_uri_scheme_protocol(protocols::FONT_SCHEME, |ctx, _req| {
            let app = ctx.app_handle();
            let settings = app
                .try_state::<AppState>()
                .and_then(|s| s.backend.settings_store());
            protocols::build_font_response(app, settings)
        })
        .setup(|app| {
            let paths = AppPaths::resolve();
            let app_data_root = paths::default_app_data_root_if_shared();
            let legacy_dir = migration::detect_legacy_electron_dir(
                &paths.user_data_dir,
                app_data_root.as_deref(),
                cfg!(debug_assertions),
            );
            migration::migrate_user_data(legacy_dir.as_deref(), &paths.user_data_dir).map_err(
                |err| {
                    eprintln!("[hibiki] User data migration failed (rolled back): {err}");
                    std::io::Error::other(err.to_string())
                },
            )?;
            #[cfg(target_os = "macos")]
            music_desktop_core::media_session::attach_main_loop().map_err(std::io::Error::other)?;

            let backend =
                BackendHost::start(app.handle().clone(), &paths).map_err(std::io::Error::other)?;
            let settings = backend.settings_store();
            let ignore_ssl = settings
                .as_ref()
                .and_then(|s| s.get("ignore_ssl"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let enable_tray = settings
                .as_ref()
                .and_then(|s| s.get("window_enable_tray"))
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let global_media = settings
                .as_ref()
                .and_then(|s| s.get("global_media_hotkeys"))
                .and_then(|v| v.as_bool())
                .unwrap_or(true);

            let state = AppState {
                paths: paths.clone(),
                backend: backend.clone(),
                proxy: HttpProxyState::new(ignore_ssl),
                shortcuts: ShortcutManager::default(),
                power: PowerBlocker::default(),
                exit_from_tray: AtomicBool::new(false),
                local_visualizer_surface_visible: AtomicBool::new(false),
            };
            if global_media {
                state.shortcuts.enable_media_keys(app.handle(), &backend);
            }
            app.manage(state);

            let _ = tray_menu::setup_app_menu(app.handle());
            if enable_tray {
                let _ = tray_menu::setup_tray(app.handle(), &paths);
            }
            window::create_main_window(app.handle(), settings, true)
                .map_err(std::io::Error::other)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap_runtime,
            commands::backend_request,
            commands::remote_configure_host,
            commands::remote_update_queue_raw,
            commands::window_minimize,
            commands::window_maximize,
            commands::window_unmaximize,
            commands::window_close,
            commands::window_quit,
            commands::window_devtools,
            commands::window_clear_cache,
            commands::app_restart,
            commands::set_zoom_factor,
            commands::set_theme,
            commands::set_global_shortcuts,
            commands::enable_media_keys,
            commands::disable_media_keys,
            commands::set_input_focused,
            commands::set_log_level,
            commands::power_save_blocker_start,
            commands::power_save_blocker_stop,
            commands::visualizer_read_raw,
            commands::visualizer_set_local_surface_visible,
            commands::register_allowed_server_origins,
            commands::proxy_http_request,
            commands::open_file_selector,
            commands::open_folder_selector,
            commands::open_item,
            commands::open_application_directory,
            commands::open_custom_css_folder,
            commands::open_themes_folder,
            commands::open_logs_folder,
            commands::download_url,
            commands::export_diagnostics,
            commands::load_pending_user_data_snapshot,
            commands::mark_user_data_snapshot_imported,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Hibiki Tauri application")
        .run(|app, event| {
            handle_run_event(app, event);
        });
}

#[cfg(any(target_os = "macos", test))]
fn should_reopen_main_window(has_visible_windows: bool) -> bool {
    !has_visible_windows
}

fn handle_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    match event {
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } if should_reopen_main_window(has_visible_windows) => {
            if app.get_webview_window("main").is_some() {
                tray_menu::show_main_window(app);
            } else {
                let settings = app
                    .try_state::<AppState>()
                    .and_then(|s| s.backend.settings_store());
                let _ = window::create_main_window(app, settings, false);
            }
        }
        tauri::RunEvent::Exit => {
            if let Some(state) = app.try_state::<AppState>() {
                let _ = state.power.stop();
                state.backend.shutdown();
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reopens_main_window_only_when_none_visible() {
        assert!(should_reopen_main_window(false));
        assert!(!should_reopen_main_window(true));
    }
}

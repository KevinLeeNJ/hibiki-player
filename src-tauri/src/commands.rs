use crate::diagnostics::{
    export_diagnostics_archive, ExportDiagnosticsPayload, ExportDiagnosticsResult,
};
use crate::proxy::ProxyHttpRequest;
use crate::shortcuts::HotkeyBindingEntry;
use crate::tray_menu::hide_main_window_to_tray;
use crate::visualizer::encode_visualizer_packet;
use crate::window::parse_theme;
use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::ipc::Response as IpcResponse;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapRuntimeResponse {
    pub disable_auto_updates: bool,
    pub env: BootstrapEnv,
    pub host: &'static str,
    pub ignore_cors: bool,
    pub ignore_ssl: bool,
    pub is_linux: bool,
    #[serde(rename = "isMacOS")]
    pub is_mac_os: bool,
    pub is_windows: bool,
    pub locale: Option<String>,
    pub platform: &'static str,
    pub separator: &'static str,
}

#[cfg(target_os = "macos")]
pub fn detect_system_locale() -> Option<String> {
    use std::ffi::{c_char, c_void, CStr};
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFLocaleCopyPreferredLanguages() -> *const c_void;
        fn CFArrayGetCount(the_array: *const c_void) -> isize;
        fn CFArrayGetValueAtIndex(the_array: *const c_void, idx: isize) -> *const c_void;
        fn CFStringGetCString(
            the_string: *const c_void,
            buffer: *mut c_char,
            buffer_size: isize,
            encoding: u32,
        ) -> bool;
        fn CFRelease(cf: *const c_void);
    }
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    unsafe {
        let langs = CFLocaleCopyPreferredLanguages();
        if langs.is_null() {
            return None;
        }
        let result = if CFArrayGetCount(langs) > 0 {
            let first = CFArrayGetValueAtIndex(langs, 0);
            if first.is_null() {
                None
            } else {
                let mut buf = [0 as c_char; 64];
                if CFStringGetCString(
                    first,
                    buf.as_mut_ptr(),
                    buf.len() as isize,
                    K_CF_STRING_ENCODING_UTF8,
                ) {
                    CStr::from_ptr(buf.as_ptr())
                        .to_str()
                        .ok()
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                } else {
                    None
                }
            }
        } else {
            None
        };
        CFRelease(langs);
        result
    }
}

#[cfg(target_os = "windows")]
pub fn detect_system_locale() -> Option<String> {
    const MUI_LANGUAGE_NAME: u32 = 0x08;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserPreferredUILanguages(
            dw_flags: u32,
            pul_num_languages: *mut u32,
            pwsz_languages_buffer: *mut u16,
            pcch_languages_buffer: *mut u32,
        ) -> i32;
        fn GetUserDefaultLocaleName(lp_locale_name: *mut u16, cch_locale_name: i32) -> i32;
    }
    unsafe {
        let mut num_langs: u32 = 0;
        let mut buf_len: u32 = 0;
        if GetUserPreferredUILanguages(
            MUI_LANGUAGE_NAME,
            &mut num_langs,
            std::ptr::null_mut(),
            &mut buf_len,
        ) != 0
            && buf_len > 1
        {
            let mut buf = vec![0u16; buf_len as usize];
            if GetUserPreferredUILanguages(
                MUI_LANGUAGE_NAME,
                &mut num_langs,
                buf.as_mut_ptr(),
                &mut buf_len,
            ) != 0
            {
                let first_end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                let first = String::from_utf16_lossy(&buf[..first_end])
                    .trim()
                    .to_string();
                if !first.is_empty() {
                    return Some(first);
                }
            }
        }
        let mut buf = [0u16; 85];
        let len = GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32);
        if len > 1 {
            let locale = String::from_utf16_lossy(&buf[..(len as usize - 1)])
                .trim()
                .to_string();
            if !locale.is_empty() {
                return Some(locale);
            }
        }
    }
    None
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn detect_system_locale() -> Option<String> {
    locale_from_env(|key| env::var(key).ok())
}

#[cfg(any(test, not(any(target_os = "macos", target_os = "windows"))))]
fn locale_from_env(read: impl Fn(&str) -> Option<String>) -> Option<String> {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .into_iter()
        .filter_map(read)
        .find_map(|value| normalize_env_locale(&value))
}

#[cfg(any(test, not(any(target_os = "macos", target_os = "windows"))))]
fn normalize_env_locale(raw: &str) -> Option<String> {
    let base = raw.split(['.', '@']).next()?.trim();
    if base.is_empty() || base.eq_ignore_ascii_case("C") || base.eq_ignore_ascii_case("POSIX") {
        return None;
    }
    Some(base.replace('_', "-"))
}

#[derive(Debug, Serialize)]
#[allow(non_snake_case)]
pub struct BootstrapEnv {
    pub LEGACY_AUTHENTICATION: bool,
    pub REMOTE_URL: String,
    pub SERVER_LOCK: bool,
    pub SERVER_NAME: String,
    pub SERVER_TYPE: Option<String>,
    pub SERVER_URL: String,
    pub START_MAXIMIZED: Option<bool>,
}

#[tauri::command]
pub fn bootstrap_runtime(state: State<'_, AppState>) -> BootstrapRuntimeResponse {
    let settings = state.backend.settings_store();
    let start_maximized = settings
        .as_ref()
        .and_then(|s| s.get("maximized"))
        .and_then(|v| v.as_bool());
    let ignore_ssl = settings
        .as_ref()
        .and_then(|s| s.get("ignore_ssl"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let ignore_cors = settings
        .as_ref()
        .and_then(|s| s.get("ignore_cors"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let server_type =
        env::var("SERVER_TYPE")
            .ok()
            .and_then(|v| match v.to_ascii_lowercase().as_str() {
                "jellyfin" => Some("jellyfin".to_string()),
                "local" => Some("local".to_string()),
                "navidrome" => Some("navidrome".to_string()),
                "subsonic" => Some("subsonic".to_string()),
                _ => None,
            });
    let has_server_type = server_type.is_some();

    BootstrapRuntimeResponse {
        disable_auto_updates: true,
        env: BootstrapEnv {
            LEGACY_AUTHENTICATION: has_server_type
                && env::var("LEGACY_AUTHENTICATION")
                    .map(|v| v.eq_ignore_ascii_case("true"))
                    .unwrap_or(false),
            REMOTE_URL: env::var("REMOTE_URL").unwrap_or_default(),
            SERVER_LOCK: has_server_type
                && env::var("SERVER_LOCK")
                    .map(|v| v.eq_ignore_ascii_case("true"))
                    .unwrap_or(false),
            SERVER_NAME: env::var("SERVER_NAME").unwrap_or_default(),
            SERVER_TYPE: server_type,
            SERVER_URL: env::var("SERVER_URL").unwrap_or_else(|_| "http://".to_string()),
            START_MAXIMIZED: start_maximized,
        },
        host: "tauri",
        ignore_cors,
        ignore_ssl,
        is_linux: cfg!(target_os = "linux"),
        is_mac_os: cfg!(target_os = "macos"),
        is_windows: cfg!(target_os = "windows"),
        locale: detect_system_locale(),
        platform: if cfg!(target_os = "windows") {
            "win32"
        } else if cfg!(target_os = "macos") {
            "darwin"
        } else if cfg!(target_os = "linux") {
            "linux"
        } else {
            "other"
        },
        separator: if cfg!(target_os = "windows") {
            "\\"
        } else {
            "/"
        },
    }
}

const HOST_ONLY_RPC_METHODS: &[&str] = &[
    "storeOpen",
    "settingsInit",
    "customThemesInit",
    "coverArtConfigure",
    "mprisInit",
    "shutdown",
];

fn validate_webview_rpc_method(method: &str) -> Result<(), String> {
    if HOST_ONLY_RPC_METHODS.contains(&method) {
        return Err("Method is restricted to host".into());
    }
    Ok(())
}

fn parse_cache_mb(value: Option<&Value>) -> Option<u64> {
    let v = value?;
    v.as_u64()
        .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
        .map(|mb| mb.clamp(64, 10_240))
}

#[tauri::command]
pub async fn backend_request(
    state: State<'_, AppState>,
    method: String,
    params: Option<Value>,
) -> Result<Value, String> {
    validate_webview_rpc_method(&method)?;
    let mut updated_ignore_ssl: Option<bool> = None;
    let mut updated_proxy = false;
    let mut updated_cache_mb: Option<u64> = None;
    if method == "settingsSet" {
        if let Some(p) = &params {
            let prop = p.get("property").and_then(Value::as_str);
            if prop == Some("ignore_ssl") {
                if let Some(enabled) = p.get("value").and_then(Value::as_bool) {
                    state.proxy.set_ignore_ssl(enabled);
                    music_audio_engine::set_ignore_ssl(enabled);
                    updated_ignore_ssl = Some(enabled);
                }
            } else if prop == Some("network_proxy_enabled") || prop == Some("network_proxy_url") {
                updated_proxy = true;
            } else if prop == Some("cover_cache_max_mb") {
                updated_cache_mb = parse_cache_mb(p.get("value"));
            }
        }
    }
    let res = state.backend.request(&method, params).await?;
    if updated_proxy {
        let settings = state.backend.settings_store();
        let (proxy_cfg, _) = crate::backend::read_network_settings(settings.as_deref());
        state.proxy.configure_proxy(&proxy_cfg)?;
        music_audio_engine::set_proxy_config(proxy_cfg.enabled, proxy_cfg.url);
        let ignore_ssl = updated_ignore_ssl.unwrap_or_else(|| state.proxy.is_ignore_ssl());
        let _ = state
            .backend
            .reconfigure_cover_cache(
                &state.paths.user_data_dir,
                &state.paths.cover_cache_db_path,
                ignore_ssl,
            )
            .await;
    } else if let Some(enabled) = updated_ignore_ssl {
        let _ = state
            .backend
            .reconfigure_cover_cache(
                &state.paths.user_data_dir,
                &state.paths.cover_cache_db_path,
                enabled,
            )
            .await;
    } else if let Some(mb) = updated_cache_mb {
        let _ = state
            .backend
            .request(
                "coverArtSetMaxSize",
                Some(json!({ "maxDiskBytes": mb * 1024 * 1024 })),
            )
            .await;
    }
    Ok(res)
}

#[tauri::command]
pub fn window_minimize(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>) {
    let minimize_to_tray = state
        .backend
        .settings_store()
        .and_then(|s| s.get("window_minimize_to_tray"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if minimize_to_tray {
        hide_main_window_to_tray(&app);
    } else {
        let _ = window.minimize();
    }
}

#[tauri::command]
pub fn window_maximize(window: WebviewWindow) {
    let _ = window.maximize();
}

#[tauri::command]
pub fn window_unmaximize(window: WebviewWindow) {
    let _ = window.unmaximize();
}

#[tauri::command]
pub fn window_close(window: WebviewWindow) {
    let _ = window.close();
}

#[tauri::command]
pub fn window_quit(app: AppHandle, state: State<'_, AppState>) {
    state.exit_from_tray.store(true, Ordering::Release);
    state.backend.shutdown();
    app.exit(0);
}

#[tauri::command]
pub fn window_devtools(window: WebviewWindow) {
    #[cfg(any(debug_assertions, feature = "devtools"))]
    {
        window.open_devtools();
    }
    #[cfg(not(any(debug_assertions, feature = "devtools")))]
    let _ = window;
}

#[tauri::command]
pub async fn window_clear_cache(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _ = window.clear_all_browsing_data();
    let _ = state.backend.request("coverArtClear", None).await;
    let _ = state.backend.request("metadataCacheClear", None).await;
    let _ = state.backend.request("serverCacheClear", None).await;
    let _ = state.backend.request("lyricsClearCache", None).await;
    let _ = state.backend.request("waveformClear", None).await;
    Ok(())
}

#[tauri::command]
pub fn app_restart(app: AppHandle, state: State<'_, AppState>) {
    state.exit_from_tray.store(true, Ordering::Release);
    state.backend.shutdown();
    app.restart();
}

#[tauri::command]
pub fn set_zoom_factor(window: WebviewWindow, zoom_factor: f64) {
    if zoom_factor.is_finite() && zoom_factor > 0.0 {
        let _ = window.set_zoom((zoom_factor / 100.0).clamp(0.25, 5.0));
    }
}

#[tauri::command]
pub fn set_theme(window: WebviewWindow, state: State<'_, AppState>, theme: String) {
    let _ = window.set_theme(parse_theme(&theme));
    if let Some(store) = state.backend.settings_store() {
        store.update_in_memory([("theme", json!(theme))]);
        tauri::async_runtime::spawn_blocking(move || crate::window::flush_settings(&store));
    }
}

#[tauri::command]
pub fn set_global_shortcuts(
    app: AppHandle,
    state: State<'_, AppState>,
    bindings: HashMap<String, HotkeyBindingEntry>,
) {
    state
        .shortcuts
        .apply_global_shortcuts(&app, &state.backend, bindings);
}

#[tauri::command]
pub fn enable_media_keys(app: AppHandle, state: State<'_, AppState>) {
    state.shortcuts.enable_media_keys(&app, &state.backend);
}

#[tauri::command]
pub fn disable_media_keys(app: AppHandle, state: State<'_, AppState>) {
    state.shortcuts.disable_media_keys(&app);
}

#[tauri::command]
pub fn power_save_blocker_start(state: State<'_, AppState>, full: bool) -> u32 {
    state.power.start(full)
}

#[tauri::command]
pub fn power_save_blocker_stop(state: State<'_, AppState>) -> bool {
    state.power.stop()
}

#[tauri::command]
pub async fn visualizer_read_raw(state: State<'_, AppState>) -> Result<IpcResponse, String> {
    let Some(raw) = state.backend.read_visualizer_samples_raw().await? else {
        return Ok(IpcResponse::new(Vec::new()));
    };
    let packet = encode_visualizer_packet(raw.generation, raw.sample_rate, &raw.pcm_bytes)
        .unwrap_or_default();
    Ok(IpcResponse::new(packet))
}

#[tauri::command]
pub fn visualizer_set_local_surface_visible(state: State<'_, AppState>, visible: bool) {
    state
        .local_visualizer_surface_visible
        .store(visible, Ordering::Release);
}

#[tauri::command]
pub fn register_allowed_server_origins(state: State<'_, AppState>, urls: Vec<String>) {
    state.proxy.register_origins(&urls);
}

#[tauri::command]
pub async fn proxy_http_request(
    state: State<'_, AppState>,
    request: ProxyHttpRequest,
) -> Result<IpcResponse, String> {
    let frame = state.proxy.send_frame(request).await?;
    Ok(IpcResponse::new(frame))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDialogFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDialogOptions {
    pub title: Option<String>,
    pub default_path: Option<String>,
    #[serde(default)]
    pub filters: Vec<FileDialogFilter>,
}

#[tauri::command]
pub async fn open_file_selector(
    app: AppHandle,
    options: Option<FileDialogOptions>,
) -> Result<Option<String>, String> {
    let opts = options.unwrap_or_default();
    let mut dialog = app.dialog().file();
    if let Some(title) = opts.title {
        dialog = dialog.set_title(title);
    }
    if let Some(default_path) = opts.default_path {
        let p = Path::new(&default_path);
        if p.is_dir() {
            dialog = dialog.set_directory(p);
        } else if let Some(parent) = p.parent() {
            if parent.is_dir() {
                dialog = dialog.set_directory(parent);
            }
        }
    }
    for filter in &opts.filters {
        let exts: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(&filter.name, &exts);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_file(move |picked| {
        let _ = tx.send(picked);
    });
    let chosen = rx.await.ok().flatten();
    Ok(chosen
        .and_then(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn open_folder_selector(
    app: AppHandle,
    options: Option<FileDialogOptions>,
) -> Result<Option<String>, String> {
    let opts = options.unwrap_or_default();
    let mut dialog = app.dialog().file();
    if let Some(title) = opts.title {
        dialog = dialog.set_title(title);
    }
    if let Some(default_path) = opts.default_path {
        let p = Path::new(&default_path);
        if p.is_dir() {
            dialog = dialog.set_directory(p);
        }
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let chosen = rx.await.ok().flatten();
    Ok(chosen
        .and_then(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().to_string()))
}

const ALLOWED_MEDIA_EXTENSIONS: &[&str] = &[
    "aac", "ac3", "aif", "aiff", "alac", "ape", "avif", "bmp", "caf", "cue", "dff", "dsf", "dts",
    "eac3", "flac", "gif", "jpeg", "jpg", "lrc", "m3u", "m3u8", "m4a", "mid", "midi", "mka", "mp3",
    "mp4", "mpc", "nfo", "ogg", "opus", "pls", "png", "shn", "spx", "srt", "svg", "tak", "tif",
    "tiff", "tta", "vtt", "wav", "webm", "webp", "wma", "wv",
];

fn is_allowed_media_file(path: &Path) -> bool {
    path.is_file()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| {
                ALLOWED_MEDIA_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
            })
}

fn validate_open_item_path(path: &Path, allowed_roots: &[PathBuf]) -> Result<PathBuf, String> {
    let canonical = std::fs::canonicalize(path).map_err(|_| "Path does not exist".to_string())?;
    let in_allowed_root = allowed_roots.iter().any(|root| {
        std::fs::canonicalize(root)
            .map(|canon_root| canonical.starts_with(&canon_root))
            .unwrap_or(false)
    });
    if in_allowed_root || is_allowed_media_file(&canonical) {
        return Ok(canonical);
    }
    Err("Path is not in an allowed location".into())
}

#[tauri::command]
pub fn open_item(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<(), String> {
    let roots = [
        state.paths.user_data_dir.clone(),
        state.paths.logs_dir.clone(),
        state.paths.themes_dir.clone(),
    ];
    let canonical = validate_open_item_path(Path::new(&path), &roots)?;
    app.opener()
        .reveal_item_in_dir(&canonical)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_application_directory(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    open_dir(&app, &state.paths.user_data_dir)
}

#[tauri::command]
pub fn open_custom_css_folder(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    open_dir(&app, &state.paths.user_data_dir)
}

#[tauri::command]
pub fn open_themes_folder(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    open_dir(&app, &state.paths.themes_dir)
}

#[tauri::command]
pub fn open_logs_folder(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    open_dir(&app, &state.paths.logs_dir)
}

fn open_dir(app: &AppHandle, dir: &Path) -> Result<bool, String> {
    let _ = std::fs::create_dir_all(dir);
    app.opener()
        .open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn download_url(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Invalid download URL".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_diagnostics(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: Option<ExportDiagnosticsPayload>,
) -> Result<ExportDiagnosticsResult, String> {
    export_diagnostics_archive(
        &app,
        &state.paths,
        state.backend.settings_store(),
        payload.unwrap_or_default(),
    )
    .await
}

#[tauri::command]
pub fn main_paint_ready(app: AppHandle) {
    crate::webview_suspend::notify_main_paint_ready(&app);
}

#[tauri::command]
pub fn drain_wake_events(app: AppHandle, state: State<'_, AppState>) -> Vec<(String, Value)> {
    crate::webview_suspend::drain_wake_events(&app, &state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bootstrap_runtime_serializes_is_mac_os_with_uppercase_os() {
        let resp = BootstrapRuntimeResponse {
            disable_auto_updates: true,
            env: BootstrapEnv {
                LEGACY_AUTHENTICATION: false,
                REMOTE_URL: String::new(),
                SERVER_LOCK: false,
                SERVER_NAME: String::new(),
                SERVER_TYPE: None,
                SERVER_URL: "http://".into(),
                START_MAXIMIZED: None,
            },
            host: "tauri",
            ignore_cors: false,
            ignore_ssl: false,
            is_linux: false,
            is_mac_os: true,
            is_windows: false,
            locale: Some("zh-Hans-CN".into()),
            platform: "darwin",
            separator: "/",
        };
        let serialized = serde_json::to_value(&resp).expect("serialize bootstrap runtime");
        assert_eq!(serialized.get("isMacOS"), Some(&Value::Bool(true)));
        assert_eq!(serialized.get("isMacOs"), None);
        assert_eq!(
            serialized.get("locale"),
            Some(&Value::String("zh-Hans-CN".into()))
        );
    }

    #[test]
    fn detects_and_normalizes_system_locale() {
        assert_eq!(normalize_env_locale("zh_CN.UTF-8"), Some("zh-CN".into()));
        assert_eq!(normalize_env_locale("en_US@euro"), Some("en-US".into()));
        assert_eq!(normalize_env_locale("C.UTF-8"), None);
        assert_eq!(normalize_env_locale("POSIX"), None);
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        assert!(detect_system_locale().is_some());
    }

    #[test]
    fn locale_env_respects_precedence_and_accepts_no_preference() {
        let detect = |all: Option<&str>, messages: Option<&str>, lang: Option<&str>| {
            let vars = std::collections::HashMap::from([
                ("LC_ALL", all),
                ("LC_MESSAGES", messages),
                ("LANG", lang),
            ]);
            locale_from_env(|key| vars[key].map(str::to_owned))
        };
        assert_eq!(
            detect(Some("zh_CN"), Some("ja"), Some("en")).as_deref(),
            Some("zh-CN")
        );
        assert_eq!(
            detect(Some("C"), Some("ja"), Some("en")).as_deref(),
            Some("ja")
        );
        assert_eq!(
            detect(None, None, Some("en_US.UTF-8")).as_deref(),
            Some("en-US")
        );
        assert_eq!(detect(None, Some("POSIX"), Some("C.UTF-8")), None);
        assert_eq!(detect(None, None, None), None);
    }

    #[test]
    fn blocks_host_only_rpc_methods_from_webview() {
        for method in HOST_ONLY_RPC_METHODS {
            assert_eq!(
                validate_webview_rpc_method(method),
                Err("Method is restricted to host".into())
            );
        }
        for allowed in [
            "settingsGet",
            "settingsSet",
            "audioPlay",
            "localLibraryScan",
        ] {
            assert!(validate_webview_rpc_method(allowed).is_ok());
        }
    }

    #[test]
    fn validates_open_item_paths_against_roots_and_media_extensions() {
        let base = std::env::temp_dir().join(format!("hibiki-open-item-{}", std::process::id()));
        let allowed_dir = base.join("app-data");
        let outside_dir = base.join("outside");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&allowed_dir).unwrap();
        std::fs::create_dir_all(&outside_dir).unwrap();

        let in_root = allowed_dir.join("config.json");
        let outside_media = outside_dir.join("track.flac");
        let outside_lyrics = outside_dir.join("track.lrc");
        let outside_secret = outside_dir.join("id_rsa");
        std::fs::write(&in_root, "{}").unwrap();
        std::fs::write(&outside_media, b"fLaC").unwrap();
        std::fs::write(&outside_lyrics, "[00:00.00]hi").unwrap();
        std::fs::write(&outside_secret, "secret").unwrap();

        let roots = [allowed_dir.clone()];
        assert!(validate_open_item_path(&in_root, &roots).is_ok());
        assert!(validate_open_item_path(&outside_media, &roots).is_ok());
        assert!(validate_open_item_path(&outside_lyrics, &roots).is_ok());
        assert!(validate_open_item_path(&outside_secret, &roots).is_err());
        assert!(validate_open_item_path(&outside_dir, &roots).is_err());
        assert!(validate_open_item_path(&base.join("missing.mp3"), &roots).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }
}

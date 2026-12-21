use std::env;
use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct AppPaths {
    pub user_data_dir: PathBuf,
    pub cover_cache_db_path: PathBuf,
    pub legacy_cover_cache_dir: PathBuf,
    pub themes_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub db_path: PathBuf,
    pub remote_static_dir: PathBuf,
    pub assets_dir: PathBuf,
}

impl AppPaths {
    pub fn resolve() -> Self {
        let user_data_dir = resolve_user_data_dir();
        let cover_cache_db_path = user_data_dir.join("hibiki-cache.sqlite");
        let legacy_cover_cache_dir = user_data_dir.join("cover-cache");
        let themes_dir = user_data_dir.join("Themes");
        let logs_dir = user_data_dir.join("logs");
        let db_path = user_data_dir.join("hibiki.sqlite");
        let remote_static_dir = resolve_remote_static_dir();
        let assets_dir = resolve_assets_dir();

        let _ = std::fs::create_dir_all(&user_data_dir);
        let _ = std::fs::create_dir_all(&logs_dir);

        Self {
            user_data_dir,
            cover_cache_db_path,
            legacy_cover_cache_dir,
            themes_dir,
            logs_dir,
            db_path,
            remote_static_dir,
            assets_dir,
        }
    }
}

pub fn is_isolated_profile() -> bool {
    env::var("HIBIKI_USER_DATA_DIR")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
}

pub fn default_app_data_root_if_shared() -> Option<PathBuf> {
    if is_isolated_profile() {
        None
    } else {
        Some(default_app_data_root())
    }
}

fn resolve_user_data_dir() -> PathBuf {
    if let Ok(override_dir) = env::var("HIBIKI_USER_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    let base = default_app_data_root();
    let folder = if cfg!(debug_assertions) {
        "Hibiki-dev"
    } else {
        "Hibiki"
    };
    base.join(folder)
}

#[cfg(target_os = "windows")]
fn default_app_data_root() -> PathBuf {
    env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::temp_dir().join("Hibiki"))
}

#[cfg(target_os = "macos")]
fn default_app_data_root() -> PathBuf {
    env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Library/Application Support"))
        .unwrap_or_else(|| env::temp_dir().join("Hibiki"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn default_app_data_root() -> PathBuf {
    if let Some(xdg) = env::var_os("XDG_CONFIG_HOME") {
        return PathBuf::from(xdg);
    }
    env::var_os("HOME")
        .map(|home| PathBuf::from(home).join(".config"))
        .unwrap_or_else(|| env::temp_dir().join("Hibiki"))
}

fn resolve_remote_static_dir() -> PathBuf {
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            for candidate in [
                dir.join("remote"),
                dir.join("resources").join("remote"),
                dir.join("..").join("Resources").join("remote"),
                dir.join("..").join("remote"),
            ] {
                if candidate.is_dir() {
                    return candidate;
                }
            }
        }
    }
    env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("out")
        .join("remote")
}

fn resolve_assets_dir() -> PathBuf {
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            for candidate in [
                dir.join("assets"),
                dir.join("resources").join("assets"),
                dir.join("..").join("Resources").join("assets"),
                dir.join("..").join("assets"),
            ] {
                if candidate.is_dir() {
                    return candidate;
                }
            }
        }
    }
    env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("assets")
}

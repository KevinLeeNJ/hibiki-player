use parking_lot::Mutex;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub const LOG_FILE_NAME: &str = "hibiki.log";
const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;
const MAX_LOG_FILES: usize = 5;

static GLOBAL_LOGGER: OnceLock<RotatingFileLogger> = OnceLock::new();

pub struct RotatingFileLogger {
    inner: Mutex<LoggerInner>,
}

struct LoggerInner {
    logs_dir: PathBuf,
    max_bytes: u64,
    max_files: usize,
}

impl RotatingFileLogger {
    pub fn new(logs_dir: PathBuf) -> Self {
        Self::with_limits(logs_dir, MAX_LOG_BYTES, MAX_LOG_FILES)
    }

    pub fn with_limits(logs_dir: PathBuf, max_bytes: u64, max_files: usize) -> Self {
        Self {
            inner: Mutex::new(LoggerInner {
                logs_dir,
                max_bytes,
                max_files: max_files.max(1),
            }),
        }
    }

    pub fn log(&self, level: &str, message: &str) {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let line = format!("[{ts}] [{level}] {message}\n");
        let guard = self.inner.lock();
        let _ = write_and_rotate(&guard, line.as_bytes());
    }
}

fn write_and_rotate(inner: &LoggerInner, bytes: &[u8]) -> std::io::Result<()> {
    fs::create_dir_all(&inner.logs_dir)?;
    let active = inner.logs_dir.join(LOG_FILE_NAME);
    let current_len = fs::metadata(&active).map(|m| m.len()).unwrap_or(0);
    if current_len > 0 && current_len.saturating_add(bytes.len() as u64) > inner.max_bytes {
        rotate_files(&inner.logs_dir, inner.max_files);
    }
    let mut file = OpenOptions::new().create(true).append(true).open(&active)?;
    file.write_all(bytes)
}

fn rotate_files(logs_dir: &Path, max_files: usize) {
    let oldest = logs_dir.join(format!("{LOG_FILE_NAME}.{}", max_files - 1));
    let _ = fs::remove_file(oldest);
    for idx in (1..max_files - 1).rev() {
        let src = logs_dir.join(format!("{LOG_FILE_NAME}.{idx}"));
        let dst = logs_dir.join(format!("{LOG_FILE_NAME}.{}", idx + 1));
        if src.exists() {
            let _ = fs::rename(src, dst);
        }
    }
    let active = logs_dir.join(LOG_FILE_NAME);
    if active.exists() && max_files > 1 {
        let _ = fs::rename(active, logs_dir.join(format!("{LOG_FILE_NAME}.1")));
    }
}

pub fn init(logs_dir: PathBuf) {
    if GLOBAL_LOGGER.set(RotatingFileLogger::new(logs_dir)).is_ok() {
        install_panic_hook();
    }
    log_info("Hibiki logger initialized");
}

pub fn log_info(message: &str) {
    if let Some(logger) = GLOBAL_LOGGER.get() {
        logger.log("INFO", message);
    }
}

pub fn log_error(message: &str) {
    if let Some(logger) = GLOBAL_LOGGER.get() {
        logger.log("ERROR", message);
    }
}

fn install_panic_hook() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log_error(&format!("PANIC: {info}"));
        prev(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotates_logs_and_caps_file_count() {
        let dir = std::env::temp_dir().join(format!("hibiki-log-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let logger = RotatingFileLogger::with_limits(dir.clone(), 48, 5);

        for i in 0..10 {
            logger.log("INFO", &format!("entry-{i:02}-padding-for-rotation"));
        }

        assert!(dir.join(LOG_FILE_NAME).is_file());
        for idx in 1..=4 {
            assert!(dir.join(format!("{LOG_FILE_NAME}.{idx}")).is_file());
        }
        assert!(!dir.join(format!("{LOG_FILE_NAME}.5")).exists());
        let latest = fs::read_to_string(dir.join(LOG_FILE_NAME)).unwrap();
        assert!(latest.contains("entry-09"));
        let _ = fs::remove_dir_all(&dir);
    }
}

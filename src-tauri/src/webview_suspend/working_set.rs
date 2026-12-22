// Adapted from LingyunStudio/RustMusic (src-tauri/src/webview_suspend.rs)
// Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
// Modified for Hibiki: extracted working-set trimming into a dedicated submodule.

#[cfg(windows)]
mod imp {
    use parking_lot::Mutex;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
    use windows::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
    };

    const PID_CACHE_TTL: Duration = Duration::from_secs(30);

    static CACHED_BROWSER_PID: AtomicU32 = AtomicU32::new(0);
    static CACHED_WEBVIEW_PIDS: OnceLock<Mutex<(Instant, Vec<u32>)>> = OnceLock::new();

    pub fn record_browser_pid(pid: u32) {
        if pid != 0 {
            CACHED_BROWSER_PID.store(pid, Ordering::Relaxed);
        }
    }

    fn collect_webview_entries() -> Vec<(u32, u32)> {
        let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
            return Vec::new();
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut procs = Vec::new();
        unsafe {
            if Process32FirstW(snapshot, &mut entry).is_ok() {
                loop {
                    let nul = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    let name = String::from_utf16_lossy(&entry.szExeFile[..nul]);
                    if name.eq_ignore_ascii_case("msedgewebview2.exe") {
                        procs.push((entry.th32ProcessID, entry.th32ParentProcessID));
                    }
                    if Process32NextW(snapshot, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snapshot);
        }
        procs
    }

    fn enumerate_webview_pids() -> Vec<u32> {
        let procs = collect_webview_entries();
        let my_pid = std::process::id();
        let known_browser = CACHED_BROWSER_PID.load(Ordering::Relaxed);
        let mut targets: Vec<u32> = procs
            .iter()
            .filter(|(pid, ppid)| *ppid == my_pid || (known_browser != 0 && *pid == known_browser))
            .map(|(pid, _)| *pid)
            .collect();
        loop {
            let before = targets.len();
            for (pid, ppid) in &procs {
                if !targets.contains(pid) && targets.contains(ppid) {
                    targets.push(*pid);
                }
            }
            if targets.len() == before {
                break;
            }
        }
        targets.sort_unstable();
        targets.dedup();
        targets
    }

    fn trim_pid_list(pids: &[u32]) -> (usize, bool) {
        let rights = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA;
        let mut trimmed = 0usize;
        for &pid in pids {
            let Ok(handle) = (unsafe { OpenProcess(rights, false, pid) }) else {
                return (trimmed, false);
            };
            unsafe {
                if EmptyWorkingSet(handle).is_ok() {
                    trimmed += 1;
                }
                let _ = CloseHandle(handle);
            }
        }
        (trimmed, true)
    }

    pub fn trim_webview_working_sets(include_host: bool) {
        if include_host {
            unsafe {
                let _ = EmptyWorkingSet(GetCurrentProcess());
            }
        }

        let cache = CACHED_WEBVIEW_PIDS
            .get_or_init(|| Mutex::new((Instant::now() - Duration::from_secs(60), Vec::new())));

        let cached_targets = {
            let guard = cache.lock();
            if !guard.1.is_empty() && guard.0.elapsed() < PID_CACHE_TTL {
                Some(guard.1.clone())
            } else {
                None
            }
        };

        if let Some(list) = cached_targets {
            let (_trimmed, all_ok) = trim_pid_list(&list);
            if all_ok {
                return;
            }
        }

        let targets = enumerate_webview_pids();
        {
            let mut guard = cache.lock();
            guard.0 = Instant::now();
            guard.1 = targets.clone();
        }
        let _ = trim_pid_list(&targets);
    }
}

#[cfg(windows)]
pub(crate) use imp::{record_browser_pid, trim_webview_working_sets};

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::c_void;

    #[link(name = "System")]
    unsafe extern "C" {
        fn malloc_zone_pressure_relief(zone: *mut c_void, goal: usize) -> usize;
    }

    pub fn trim_webview_working_sets(_include_host: bool) {
        unsafe {
            let _ = malloc_zone_pressure_relief(std::ptr::null_mut(), 0);
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) use imp::trim_webview_working_sets;

#[cfg(not(any(windows, target_os = "macos")))]
#[allow(dead_code)]
pub(crate) fn trim_webview_working_sets(_include_host: bool) {}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn macos_pressure_relief_runs_without_panicking() {
        trim_webview_working_sets(true);
    }
}

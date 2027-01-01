// Adapted from LingyunStudio/RustMusic (src-tauri/src/webview_suspend.rs)
// Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
// Modified for Hibiki: adapted to AppState wake queue, audio event filtering, and window reveal.

mod working_set;

use crate::AppState;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const MAX_WAKE_QUEUE_LEN: usize = 32;
const RESUSPEND_DELAY: Duration = Duration::from_secs(8);
const FALLBACK_DRAIN_DELAY: Duration = Duration::from_millis(1500);

static RESUSPEND_GEN: AtomicU64 = AtomicU64::new(0);
static WAKE_GEN: AtomicU64 = AtomicU64::new(0);
static MAIN_PAINT_READY: AtomicBool = AtomicBool::new(true);
static MAIN_REVEAL_WANTED: AtomicBool = AtomicBool::new(false);
static MAIN_RESYNC_PENDING: AtomicBool = AtomicBool::new(false);
static WAKE_NOTIFY_GEN: AtomicU64 = AtomicU64::new(0);

fn is_track_ended_event(event: &str, payload: &Value) -> bool {
    if event == "renderer-player-track-ended" {
        return true;
    }
    if event != "host-backend:audio-event" {
        return false;
    }
    if let Some(kind) = payload.get("type").and_then(Value::as_str) {
        if kind == "ended" || kind == "trackEnded" {
            return true;
        }
    }
    payload
        .get("snapshot")
        .and_then(|s| s.get("ended"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

pub(crate) fn enqueue_wake_event(queue: &mut Vec<(String, Value)>, event: String, payload: Value) {
    if is_track_ended_event(&event, &payload) {
        if let Some((last_ev, last_payload)) = queue.last() {
            if is_track_ended_event(last_ev, last_payload) && last_ev == &event {
                return;
            }
        }
    }
    if queue.len() >= MAX_WAKE_QUEUE_LEN {
        queue.remove(0);
    }
    queue.push((event, payload));
}

fn is_main_hidden(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .map(|w| !w.is_visible().unwrap_or(true))
        .unwrap_or(false)
}

fn emit_resumed(app: &AppHandle, force_visible: bool) {
    let visible = force_visible || !is_main_hidden(app);
    let _ = app.emit_to("main", "webview://resumed", json!({ "visible": visible }));
}

fn reveal_main_on_ui_thread(app: &AppHandle) {
    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_clone.get_webview_window("main") {
            let _ = window.set_skip_taskbar(false);
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    });
}

pub(crate) fn prewarm_main_webview(app: &AppHandle) {
    #[cfg(windows)]
    {
        let suspended = app
            .try_state::<AppState>()
            .map(|st| st.webview_suspended.load(Ordering::SeqCst))
            .unwrap_or(false);
        if !suspended {
            return;
        }
        MAIN_REVEAL_WANTED.store(false, Ordering::SeqCst);
        MAIN_PAINT_READY.store(false, Ordering::SeqCst);
        resume_main_webview_inner(app, false, false);
        schedule_resuspend(app);
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

pub(crate) fn notify_main_paint_ready(app: &AppHandle) {
    MAIN_PAINT_READY.store(true, Ordering::SeqCst);
    if MAIN_REVEAL_WANTED.swap(false, Ordering::SeqCst) {
        reveal_main_on_ui_thread(app);
        if MAIN_RESYNC_PENDING.swap(false, Ordering::SeqCst) {
            emit_resumed(app, true);
        }
    }
}

pub(crate) fn show_main(app: &AppHandle) {
    RESUSPEND_GEN.fetch_add(1, Ordering::SeqCst);
    let wake_gen = WAKE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let was_suspended = app
        .try_state::<AppState>()
        .map(|st| st.webview_suspended.load(Ordering::SeqCst))
        .unwrap_or(false);
    if !was_suspended && MAIN_PAINT_READY.load(Ordering::SeqCst) {
        MAIN_REVEAL_WANTED.store(false, Ordering::SeqCst);
        MAIN_RESYNC_PENDING.store(false, Ordering::SeqCst);
        reveal_main_on_ui_thread(app);
        emit_resumed(app, true);
        return;
    }
    if cfg!(target_os = "macos") && was_suspended {
        resume_main_webview_inner(app, false, true);
        MAIN_PAINT_READY.store(true, Ordering::SeqCst);
        MAIN_REVEAL_WANTED.store(false, Ordering::SeqCst);
        MAIN_RESYNC_PENDING.store(false, Ordering::SeqCst);
        reveal_main_on_ui_thread(app);
        emit_resumed(app, true);
        return;
    }
    MAIN_RESYNC_PENDING.store(true, Ordering::SeqCst);
    if was_suspended {
        MAIN_PAINT_READY.store(false, Ordering::SeqCst);
        MAIN_REVEAL_WANTED.store(true, Ordering::SeqCst);
        resume_main_webview_inner(app, false, true);
    } else {
        MAIN_REVEAL_WANTED.store(true, Ordering::SeqCst);
        if MAIN_PAINT_READY.load(Ordering::SeqCst)
            && MAIN_REVEAL_WANTED.swap(false, Ordering::SeqCst)
        {
            reveal_main_on_ui_thread(app);
            if MAIN_RESYNC_PENDING.swap(false, Ordering::SeqCst) {
                emit_resumed(app, true);
            }
            return;
        }
    }
    let fallback_ms = if was_suspended { 160 } else { 120 };
    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(fallback_ms));
        if WAKE_GEN.load(Ordering::SeqCst) != wake_gen {
            return;
        }
        if MAIN_REVEAL_WANTED.swap(false, Ordering::SeqCst) {
            MAIN_PAINT_READY.store(true, Ordering::SeqCst);
            reveal_main_on_ui_thread(&app_clone);
        }
        if MAIN_RESYNC_PENDING.swap(false, Ordering::SeqCst) {
            emit_resumed(&app_clone, true);
        }
    });
}

#[cfg(windows)]
fn set_webview_visibility_and_resume(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.with_webview(|wv| {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
            use windows::core::Interface;
            let controller = wv.controller();
            unsafe {
                let Ok(core) = controller.CoreWebView2() else {
                    return;
                };
                let mut bpid = 0u32;
                if core.BrowserProcessId(&mut bpid).is_ok() && bpid != 0 {
                    working_set::record_browser_pid(bpid);
                }
                if let Ok(cwv3) = core.cast::<ICoreWebView2_3>() {
                    let _ = cwv3.Resume();
                }
                let _ = controller.SetIsVisible(true);
            }
        });
    }
}

#[cfg(windows)]
fn handle_suspend_done(app: &AppHandle, ok: bool) {
    let still_suspended = app
        .try_state::<AppState>()
        .map(|st| st.webview_suspended.load(Ordering::SeqCst))
        .unwrap_or(false);
    if !still_suspended {
        set_webview_visibility_and_resume(app);
        return;
    }
    if ok {
        let app_trim = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(800));
            let still = app_trim
                .try_state::<AppState>()
                .map(|st| st.webview_suspended.load(Ordering::SeqCst))
                .unwrap_or(false);
            if still {
                working_set::trim_webview_working_sets(false);
            }
        });
    } else {
        if let Some(st) = app.try_state::<AppState>() {
            st.webview_suspended.store(false, Ordering::SeqCst);
        }
        MAIN_PAINT_READY.store(true, Ordering::SeqCst);
        set_webview_visibility_and_resume(app);
    }
}

#[cfg(windows)]
fn clear_suspended_flag(app: &AppHandle) {
    if let Some(st) = app.try_state::<AppState>() {
        st.webview_suspended.store(false, Ordering::SeqCst);
    }
    MAIN_PAINT_READY.store(true, Ordering::SeqCst);
}

pub(crate) fn suspend_main_webview(app: &AppHandle) {
    WAKE_GEN.fetch_add(1, Ordering::SeqCst);
    MAIN_REVEAL_WANTED.store(false, Ordering::SeqCst);
    MAIN_RESYNC_PENDING.store(false, Ordering::SeqCst);
    #[cfg(windows)]
    {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        if state.webview_suspended.swap(true, Ordering::SeqCst) {
            return;
        }
        MAIN_PAINT_READY.store(false, Ordering::SeqCst);
        let Some(win) = app.get_webview_window("main") else {
            clear_suspended_flag(app);
            return;
        };
        let app_cb = app.clone();
        if win
            .with_webview(move |webview| {
                let still = app_cb
                    .try_state::<AppState>()
                    .map(|st| st.webview_suspended.load(Ordering::SeqCst))
                    .unwrap_or(false);
                if !still {
                    return;
                }
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
                use windows::core::Interface;
                let controller = webview.controller();
                unsafe {
                    let Ok(core) = controller.CoreWebView2() else {
                        clear_suspended_flag(&app_cb);
                        return;
                    };
                    let mut bpid = 0u32;
                    if core.BrowserProcessId(&mut bpid).is_ok() && bpid != 0 {
                        working_set::record_browser_pid(bpid);
                    }
                    let Ok(cwv3) = core.cast::<ICoreWebView2_3>() else {
                        clear_suspended_flag(&app_cb);
                        return;
                    };
                    let _ = controller.SetIsVisible(false);
                    let app_done = app_cb.clone();
                    let handler = webview2_com::TrySuspendCompletedHandler::create(Box::new(
                        move |_hr, ok| {
                            handle_suspend_done(&app_done, ok);
                            Ok(())
                        },
                    ));
                    if cwv3.TrySuspend(&handler).is_err() {
                        let _ = controller.SetIsVisible(true);
                        clear_suspended_flag(&app_cb);
                    }
                }
            })
            .is_err()
        {
            clear_suspended_flag(app);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        if state.webview_suspended.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Some(cache) = state.backend.cover_cache() {
            cache.clear_memory();
        }
        let _ = app.emit_to("main", "host-backend:memory-pressure-event", json!("warn"));
        let app_trim = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(800));
            let still = app_trim
                .try_state::<AppState>()
                .map(|st| st.webview_suspended.load(Ordering::SeqCst))
                .unwrap_or(false);
            if still {
                working_set::trim_webview_working_sets(true);
            }
        });
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = app;
    }
}

pub(crate) fn resume_main_webview(app: &AppHandle, notify: bool) {
    resume_main_webview_inner(app, notify, false);
}

fn resume_main_webview_inner(app: &AppHandle, notify: bool, for_show: bool) {
    RESUSPEND_GEN.fetch_add(1, Ordering::SeqCst);
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if !state.webview_suspended.swap(false, Ordering::SeqCst) && !notify {
        return;
    }
    #[cfg(windows)]
    set_webview_visibility_and_resume(app);
    if notify {
        let notify_gen = WAKE_NOTIFY_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        let app_clone = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(120));
            if WAKE_NOTIFY_GEN.load(Ordering::SeqCst) != notify_gen {
                return;
            }
            emit_resumed(&app_clone, for_show);
            std::thread::sleep(Duration::from_millis(430));
            if WAKE_NOTIFY_GEN.load(Ordering::SeqCst) != notify_gen {
                return;
            }
            let still_pending = app_clone
                .try_state::<AppState>()
                .map(|st| !st.pending_wake_events.lock().is_empty())
                .unwrap_or(false);
            if still_pending {
                emit_resumed(&app_clone, for_show);
            }
        });
    }
}

pub(crate) fn schedule_resuspend(app: &AppHandle) {
    let gen = RESUSPEND_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(RESUSPEND_DELAY);
        if RESUSPEND_GEN.load(Ordering::SeqCst) != gen {
            return;
        }
        if is_main_hidden(&app_clone) {
            suspend_main_webview(&app_clone);
        }
    });
}

pub(crate) fn emit_to_main(app: &AppHandle, event: &str, payload: Value, wake: bool) {
    let Some(state) = app.try_state::<AppState>() else {
        let _ = app.emit(event, payload);
        return;
    };
    let suspended = state.webview_suspended.load(Ordering::SeqCst);
    if !suspended {
        let _ = app.emit_to("main", event, payload);
        if wake && is_main_hidden(app) {
            schedule_resuspend(app);
        }
        return;
    }
    if !wake {
        return;
    }
    enqueue_wake_event(
        &mut state.pending_wake_events.lock(),
        event.to_string(),
        payload,
    );
    resume_main_webview(app, true);
    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FALLBACK_DRAIN_DELAY);
        if let Some(st) = app_clone.try_state::<AppState>() {
            let leftover: Vec<(String, Value)> = {
                let mut q = st.pending_wake_events.lock();
                if q.is_empty() {
                    return;
                }
                q.drain(..).collect()
            };
            for (ev, pl) in leftover {
                let _ = app_clone.emit_to("main", &ev, pl);
            }
            schedule_resuspend(&app_clone);
        }
    });
}

pub(crate) fn drain_wake_events(app: &AppHandle, state: &AppState) -> Vec<(String, Value)> {
    let drained: Vec<(String, Value)> = state.pending_wake_events.lock().drain(..).collect();
    if is_main_hidden(app) {
        schedule_resuspend(app);
    }
    drained
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wake_event_queue_dedupes_consecutive_track_ended_and_caps_fifo() {
        let mut q = Vec::new();
        enqueue_wake_event(&mut q, "renderer-player-track-ended".into(), json!(null));
        enqueue_wake_event(&mut q, "renderer-player-track-ended".into(), json!(null));
        assert_eq!(q.len(), 1);

        enqueue_wake_event(
            &mut q,
            "host-backend:audio-event".into(),
            json!({ "type": "audioStateChanged", "snapshot": { "ended": true } }),
        );
        enqueue_wake_event(
            &mut q,
            "host-backend:audio-event".into(),
            json!({ "type": "audioStateChanged", "snapshot": { "ended": true } }),
        );
        assert_eq!(q.len(), 2);

        for i in 0..40 {
            enqueue_wake_event(&mut q, "renderer-player-next".into(), json!({ "seq": i }));
        }
        assert_eq!(q.len(), MAX_WAKE_QUEUE_LEN);
        assert_eq!(q.last().unwrap().1["seq"], 39);
    }
}

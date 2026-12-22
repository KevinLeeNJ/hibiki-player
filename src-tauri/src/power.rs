use parking_lot::Mutex;

#[derive(Default)]
pub struct PowerBlocker {
    state: Mutex<BlockerInner>,
}

#[derive(Default)]
struct BlockerInner {
    active_id: Option<u32>,
    active_full: bool,
    next_id: u32,
    #[cfg(target_os = "macos")]
    activity: music_desktop_core::power_activity::PowerActivity,
}

impl PowerBlocker {
    pub fn start(&self, full: bool) -> u32 {
        let mut inner = self.state.lock();
        if let Some(id) = inner.active_id {
            if inner.active_full != full {
                apply_platform_block(&mut inner, true, full);
                inner.active_full = full;
            }
            return id;
        }
        apply_platform_block(&mut inner, true, full);
        inner.next_id = inner.next_id.saturating_add(1);
        let id = inner.next_id;
        inner.active_id = Some(id);
        inner.active_full = full;
        id
    }

    pub fn stop(&self) -> bool {
        let mut inner = self.state.lock();
        if inner.active_id.take().is_none() {
            return false;
        }
        inner.active_full = false;
        apply_platform_block(&mut inner, false, false);
        true
    }
}

impl Drop for PowerBlocker {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

#[cfg(target_os = "windows")]
fn apply_platform_block(_inner: &mut BlockerInner, active: bool, full: bool) {
    use windows::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };

    let flags = if !active {
        ES_CONTINUOUS
    } else if full {
        ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
    } else {
        ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    };
    unsafe {
        let _ = SetThreadExecutionState(flags);
    }
}

#[cfg(target_os = "macos")]
fn apply_platform_block(inner: &mut BlockerInner, active: bool, full: bool) {
    use music_desktop_core::power_activity::PowerActivityMode;

    let mode = if !active {
        None
    } else if full {
        Some(PowerActivityMode::PreventDisplaySleep)
    } else {
        Some(PowerActivityMode::PreventSystemSleep)
    };
    inner.activity.set_mode(mode);
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn apply_platform_block(_inner: &mut BlockerInner, _active: bool, _full: bool) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn power_blocker_start_and_stop_are_idempotent() {
        let blocker = PowerBlocker::default();
        assert!(!blocker.stop());
        let id1 = blocker.start(false);
        assert!(!blocker.state.lock().active_full);
        let id2 = blocker.start(true);
        assert_eq!(id1, id2);
        assert!(blocker.state.lock().active_full);
        assert!(blocker.stop());
        assert!(!blocker.state.lock().active_full);
        assert!(!blocker.stop());
    }
}

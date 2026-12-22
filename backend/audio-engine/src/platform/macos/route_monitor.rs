use super::hal;
use crate::output::Clock;
use objc2_core_audio::{
    kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectSystemObject, kAudioObjectUnknown,
    AudioObjectID,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const HOG_EVICTION_GRACE: Duration = Duration::from_millis(800);

/// Watches `kAudioHardwarePropertyDefaultOutputDevice` on a dedicated thread so CoreAudio
/// listener registration and removal always execute on the same thread. Flags
/// `clock.route_changed` when the system default output switches to a different live device,
/// while ignoring CoreAudio's own fallback eviction when a device enters hog mode.
pub(super) struct DefaultOutputMonitor {
    shutdown_tx: Option<mpsc::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl DefaultOutputMonitor {
    pub(super) fn start(
        active_device_id: AudioObjectID,
        exclusive: bool,
        initial_devices: Vec<AudioObjectID>,
        clock: Arc<Clock>,
        route_switched: Arc<AtomicBool>,
    ) -> Option<Self> {
        let post_hog_default = exclusive.then(hal::default_output_device_id).flatten();
        let filter = Arc::new(Mutex::new(RouteFilter::new(
            active_device_id,
            exclusive,
            initial_devices,
            post_hog_default,
            Instant::now(),
        )));
        let (shutdown_tx, shutdown_rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        let thread = thread::Builder::new()
            .name("coreaudio-route-monitor".into())
            .spawn(move || {
                let addr = hal::global_addr(kAudioHardwarePropertyDefaultOutputDevice);
                let system_obj = kAudioObjectSystemObject as AudioObjectID;
                let listener = hal::PropertyListener::register(system_obj, addr, move || {
                    let new_default = hal::default_output_device_id();
                    let alive = new_default.is_some_and(hal::is_device_alive);
                    let notify = filter.lock().is_ok_and(|mut guard| {
                        guard.should_notify(new_default, alive, Instant::now())
                    });
                    if notify {
                        route_switched.store(true, Ordering::Release);
                        clock.route_changed.store(true, Ordering::Release);
                    }
                });
                match listener {
                    Ok(_listener) => {
                        let _ = ready_tx.send(true);
                        let _ = shutdown_rx.recv();
                    }
                    Err(error) => {
                        eprintln!("CoreAudio default output listener unavailable: {error}");
                        let _ = ready_tx.send(false);
                    }
                }
            })
            .ok()?;
        if ready_rx.recv().ok() == Some(true) {
            Some(Self {
                shutdown_tx: Some(shutdown_tx),
                thread: Some(thread),
            })
        } else {
            let _ = thread.join();
            None
        }
    }
}

impl Drop for DefaultOutputMonitor {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

struct RouteFilter {
    active_device_id: AudioObjectID,
    exclusive: bool,
    initial_devices: Vec<AudioObjectID>,
    evicted_fallback: Option<AudioObjectID>,
    eviction_grace_until: Instant,
}

impl RouteFilter {
    fn new(
        active_device_id: AudioObjectID,
        exclusive: bool,
        initial_devices: Vec<AudioObjectID>,
        post_hog_default: Option<AudioObjectID>,
        now: Instant,
    ) -> Self {
        let evicted_fallback = if exclusive {
            post_hog_default.filter(|&id| id != kAudioObjectUnknown && id != active_device_id)
        } else {
            None
        };
        Self {
            active_device_id,
            exclusive,
            initial_devices,
            evicted_fallback,
            eviction_grace_until: now + HOG_EVICTION_GRACE,
        }
    }

    fn should_notify(
        &mut self,
        new_default_id: Option<AudioObjectID>,
        is_alive: bool,
        now: Instant,
    ) -> bool {
        let Some(new_id) = new_default_id else {
            return false;
        };
        if new_id == kAudioObjectUnknown || new_id == self.active_device_id || !is_alive {
            return false;
        }
        if !self.exclusive {
            return true;
        }
        if self.evicted_fallback == Some(new_id) {
            return false;
        }
        // CoreAudio asynchronously evicts a hogged device from the system default to another
        // pre-existing output device. Record that fallback instead of bouncing playback to it.
        if self.evicted_fallback.is_none()
            && now <= self.eviction_grace_until
            && self.initial_devices.contains(&new_id)
        {
            self.evicted_fallback = Some(new_id);
            return false;
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_mode_notifies_on_any_different_live_default_device() {
        let now = Instant::now();
        let mut filter = RouteFilter::new(42, false, vec![42, 88], None, now);
        assert!(!filter.should_notify(None, true, now));
        assert!(!filter.should_notify(Some(kAudioObjectUnknown), true, now));
        assert!(!filter.should_notify(Some(42), true, now));
        assert!(!filter.should_notify(Some(88), false, now));
        assert!(filter.should_notify(Some(88), true, now));
    }

    #[test]
    fn exclusive_mode_ignores_coreaudio_hog_eviction_but_switches_on_new_or_third_device() {
        let now = Instant::now();
        // Case 1: coreaudiod already evicted DAC (88) to built-in speakers (42) before monitor start.
        let mut filter = RouteFilter::new(88, true, vec![42, 88], Some(42), now);
        assert!(!filter.should_notify(Some(42), true, now));
        assert!(filter.should_notify(Some(99), true, now));

        // Case 2: coreaudiod evicts DAC (88) to built-in speakers (42) asynchronously within grace.
        let mut async_filter = RouteFilter::new(88, true, vec![42, 88], Some(88), now);
        assert!(!async_filter.should_notify(Some(42), true, now + Duration::from_millis(100)));
        assert!(!async_filter.should_notify(Some(42), true, now + Duration::from_secs(2)));
        assert!(async_filter.should_notify(Some(99), true, now + Duration::from_secs(2)));

        // Case 3: sole built-in speaker (42) is hogged, then a new external DAC (88) is plugged in.
        let mut plug_filter = RouteFilter::new(42, true, vec![42], None, now);
        assert!(plug_filter.should_notify(Some(88), true, now + Duration::from_millis(50)));
    }
}

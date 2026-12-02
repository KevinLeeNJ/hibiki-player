use super::hal;
use crate::{model::AudioError, output::Clock};
use objc2_core_audio::{
    kAudioDevicePropertyAvailableNominalSampleRates, kAudioDevicePropertyHogMode,
    kAudioDevicePropertyNominalSampleRate, AudioObjectID,
};
use objc2_core_audio_types::AudioValueRange;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

pub(super) struct HogGuard {
    device_id: AudioObjectID,
    initial_rate: Option<f64>,
    restore_default_on_drop: bool,
    route_switched: Arc<AtomicBool>,
    monitor: Option<HogMonitor>,
}

impl HogGuard {
    pub(super) fn acquire(
        device_id: AudioObjectID,
        clock: Arc<Clock>,
        route_switched: Arc<AtomicBool>,
    ) -> Result<Self, AudioError> {
        let addr = hal::global_addr(kAudioDevicePropertyHogMode);
        if !hal::has_property(device_id, &addr) {
            return Err(AudioError(
                "Selected output device does not support CoreAudio exclusive (hog) mode".into(),
            ));
        }
        let owner: i32 = hal::get_scalar(device_id, &addr)?;
        let my_pid = std::process::id() as i32;
        if owner != -1 && owner != my_pid {
            return Err(AudioError(
                "Output device is already in exclusive use by another process".into(),
            ));
        }
        let restore_default_on_drop = hal::default_output_device_id() == Some(device_id);
        let rate_addr = hal::global_addr(kAudioDevicePropertyNominalSampleRate);
        let initial_rate = hal::get_scalar::<f64>(device_id, &rate_addr).ok();
        hal::set_scalar(device_id, &addr, &my_pid)?;
        let confirmed: i32 = hal::get_scalar(device_id, &addr)?;
        if confirmed != my_pid {
            return Err(AudioError(
                "Failed to acquire CoreAudio exclusive (hog) mode".into(),
            ));
        }
        let monitor = HogMonitor::start(device_id, my_pid, clock);
        Ok(Self {
            device_id,
            initial_rate,
            restore_default_on_drop,
            route_switched,
            monitor,
        })
    }
}

impl Drop for HogGuard {
    fn drop(&mut self) {
        // Stop listening before releasing hog mode so our own release does not flag a failure.
        drop(self.monitor.take());
        if !hal::is_device_alive(self.device_id) {
            return;
        }
        if let Some(initial) = self.initial_rate {
            let rate_addr = hal::global_addr(kAudioDevicePropertyNominalSampleRate);
            if let Ok(current) = hal::get_scalar::<f64>(self.device_id, &rate_addr) {
                if (current - initial).abs() >= 1.0
                    && hal::set_scalar(self.device_id, &rate_addr, &initial).is_ok()
                {
                    let _ = hal::wait_for_nominal_sample_rate(
                        self.device_id,
                        initial.round() as u32,
                        Duration::from_millis(500),
                    );
                }
            }
        }
        let hog_addr = hal::global_addr(kAudioDevicePropertyHogMode);
        let release: i32 = -1;
        let _ = hal::set_scalar(self.device_id, &hog_addr, &release);
        // CoreAudio evicts a hogged device from kAudioHardwarePropertyDefaultOutputDevice.
        // Restore it on normal release (track change, stop, quit) unless we are switching routes.
        if self.restore_default_on_drop
            && !self.route_switched.load(Ordering::Acquire)
            && hal::is_device_alive(self.device_id)
        {
            let _ = hal::set_default_output_device_id(self.device_id);
        }
    }
}

/// Watches `kAudioDevicePropertyHogMode` on a dedicated thread so CoreAudio listener add/remove
/// always execute on the same thread. Marks the stream failed if hog ownership is lost.
struct HogMonitor {
    shutdown_tx: Option<mpsc::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl HogMonitor {
    fn start(device_id: AudioObjectID, my_pid: i32, clock: Arc<Clock>) -> Option<Self> {
        let (shutdown_tx, shutdown_rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        let thread = thread::Builder::new()
            .name("coreaudio-hog-monitor".into())
            .spawn(move || {
                let hog_addr = hal::global_addr(kAudioDevicePropertyHogMode);
                let listener = hal::PropertyListener::register(device_id, hog_addr, move || {
                    let owner = hal::get_scalar::<i32>(device_id, &hog_addr).unwrap_or(-1);
                    if owner != my_pid {
                        clock.failed.store(true, Ordering::Release);
                    }
                });
                match listener {
                    Ok(_listener) => {
                        let _ = ready_tx.send(true);
                        let _ = shutdown_rx.recv();
                    }
                    Err(error) => {
                        eprintln!("CoreAudio hog mode listener unavailable: {error}");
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

impl Drop for HogMonitor {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub(super) fn ensure_not_hogged(device_id: AudioObjectID) -> Result<(), AudioError> {
    let addr = hal::global_addr(kAudioDevicePropertyHogMode);
    if !hal::has_property(device_id, &addr) {
        return Ok(());
    }
    let owner: i32 = hal::get_scalar(device_id, &addr)?;
    let my_pid = std::process::id() as i32;
    if owner != -1 && owner != my_pid {
        return Err(AudioError(
            "Output device is currently in exclusive use by another process".into(),
        ));
    }
    Ok(())
}

pub(super) fn available_nominal_rates(
    device_id: AudioObjectID,
) -> Result<Vec<(f64, f64)>, AudioError> {
    let addr = hal::global_addr(kAudioDevicePropertyAvailableNominalSampleRates);
    let ranges = hal::get_vec::<AudioValueRange>(device_id, &addr)?;
    Ok(ranges
        .into_iter()
        .map(|range| (range.mMinimum, range.mMaximum))
        .collect())
}

pub(super) fn negotiate_exclusive_rate(requested: u32, ranges: &[(f64, f64)]) -> Option<u32> {
    let mut candidates = vec![
        requested, 48000, 44100, 96000, 88200, 192000, 176400, 352800, 384000, 32000, 22050, 16000,
        11025, 8000,
    ];
    candidates.retain(|&rate| {
        let rate_f = f64::from(rate);
        ranges
            .iter()
            .any(|&(min, max)| rate_f >= min && rate_f <= max)
    });
    candidates.sort_by_key(|&rate| rate_preference(requested, rate));
    candidates.into_iter().next()
}

fn rate_preference(requested: u32, supported: u32) -> (u8, u32) {
    if supported == requested {
        (0, 0)
    } else if requested > 0 && supported.is_multiple_of(requested) {
        (1, supported)
    } else {
        (2, u32::MAX - supported)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exclusive_rate_negotiation_matches_exact_multiple_and_highest() {
        let ranges = [(44100.0, 44100.0), (48000.0, 48000.0), (88200.0, 192000.0)];
        assert_eq!(negotiate_exclusive_rate(44100, &ranges), Some(44100));
        assert_eq!(negotiate_exclusive_rate(22050, &ranges), Some(44100));
        assert_eq!(negotiate_exclusive_rate(24000, &ranges), Some(48000));
        assert_eq!(negotiate_exclusive_rate(12345, &ranges), Some(192000));
        assert_eq!(negotiate_exclusive_rate(48000, &[]), None);
    }
}

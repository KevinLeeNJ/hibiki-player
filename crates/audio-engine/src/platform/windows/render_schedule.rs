use std::{thread, time::Duration};
use wasapi::StreamMode;
use windows::{
    core::w,
    Win32::{
        Foundation::HANDLE,
        System::Threading::{AvRevertMmThreadCharacteristics, AvSetMmThreadCharacteristicsW},
    },
};

const SHARED_BUFFER_HNS: i64 = 600_000;

pub(super) fn shared_buffer_frames(rate: u32) -> u32 {
    (u64::from(rate) * SHARED_BUFFER_HNS as u64 / 10_000_000) as u32
}

pub(super) fn wait(exclusive: bool) {
    thread::sleep(Duration::from_millis(if exclusive { 2 } else { 5 }));
}

pub(super) fn stream_mode(exclusive: bool, period: i64) -> StreamMode {
    if exclusive {
        StreamMode::PollingExclusive {
            period_hns: period,
            buffer_duration_hns: period * 2,
        }
    } else {
        // Shared event mode requires a zero duration. Polling allows the stream to
        // keep PCM queued across several Windows audio engine periods.
        StreamMode::PollingShared {
            autoconvert: true,
            buffer_duration_hns: SHARED_BUFFER_HNS,
        }
    }
}

pub(super) struct AudioPriority(HANDLE);

impl AudioPriority {
    pub fn register() -> Option<Self> {
        // MMCSS applies the task to the calling thread. The guard is dropped on that thread.
        let mut task_index = 0;
        match unsafe { AvSetMmThreadCharacteristicsW(w!("Audio"), &mut task_index) } {
            Ok(handle) => Some(Self(handle)),
            Err(error) => {
                eprintln!("WASAPI MMCSS registration unavailable: {error}");
                None
            }
        }
    }
}

impl Drop for AudioPriority {
    fn drop(&mut self) {
        if let Err(error) = unsafe { AvRevertMmThreadCharacteristics(self.0) } {
            eprintln!("WASAPI MMCSS deregistration failed: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_requests_sixty_ms_with_conversion() {
        assert!(matches!(
            stream_mode(false, 100_000),
            StreamMode::PollingShared {
                autoconvert: true,
                buffer_duration_hns: 600_000,
            }
        ));
    }

    #[test]
    fn exclusive_keeps_polling_with_two_periods() {
        assert!(matches!(
            stream_mode(true, 100_000),
            StreamMode::PollingExclusive {
                period_hns: 100_000,
                buffer_duration_hns: 200_000,
            }
        ));
    }
}

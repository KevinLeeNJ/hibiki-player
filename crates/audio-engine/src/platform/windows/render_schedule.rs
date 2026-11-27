use std::{mem::size_of, sync::Once, thread, time::Duration};
use wasapi::StreamMode;
use windows::{
    core::w,
    Win32::{
        Foundation::HANDLE,
        Media::{timeBeginPeriod, timeEndPeriod, TIMERR_NOERROR},
        System::Threading::{
            AvRevertMmThreadCharacteristics, AvSetMmThreadCharacteristicsW, AvSetMmThreadPriority,
            GetCurrentProcess, ProcessPowerThrottling, SetPriorityClass, SetProcessInformation,
            ABOVE_NORMAL_PRIORITY_CLASS, AVRT_PRIORITY_HIGH,
            PROCESS_POWER_THROTTLING_CURRENT_VERSION, PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION, PROCESS_POWER_THROTTLING_STATE,
        },
    },
};

const SHARED_BUFFER_HNS: i64 = 1_500_000;
static PROCESS_REALTIME: Once = Once::new();

pub(super) fn shared_buffer_frames(rate: u32) -> u32 {
    (u64::from(rate) * SHARED_BUFFER_HNS as u64 / 10_000_000) as u32
}

pub(super) fn configure_process_realtime() {
    PROCESS_REALTIME.call_once(|| {
        // Opt out of Windows 10/11 EcoQoS and timer-resolution throttling so minimizing
        // the Electron window never throttles the audio sidecar onto low-power scheduling.
        let throttling = PROCESS_POWER_THROTTLING_STATE {
            Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED
                | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
            StateMask: 0,
        };
        unsafe {
            let process = GetCurrentProcess();
            if let Err(error) = SetProcessInformation(
                process,
                ProcessPowerThrottling,
                (&raw const throttling).cast(),
                size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
            ) {
                eprintln!("Windows audio power-throttling opt-out unavailable: {error}");
            }
            if let Err(error) = SetPriorityClass(process, ABOVE_NORMAL_PRIORITY_CLASS) {
                eprintln!("Windows audio process priority boost unavailable: {error}");
            }
        }
    });
}

pub(super) struct TimerResolution(u32);

impl TimerResolution {
    pub fn acquire() -> Option<Self> {
        let result = unsafe { timeBeginPeriod(1) };
        if result == TIMERR_NOERROR {
            Some(Self(1))
        } else {
            None
        }
    }
}

impl Drop for TimerResolution {
    fn drop(&mut self) {
        unsafe {
            let _ = timeEndPeriod(self.0);
        }
    }
}

pub(super) fn wait(exclusive: bool) {
    thread::sleep(Duration::from_millis(if exclusive { 2 } else { 5 }));
}

pub(super) fn stream_mode(exclusive: bool, period: i64, autoconvert: bool) -> StreamMode {
    if exclusive {
        StreamMode::PollingExclusive {
            period_hns: 0,
            buffer_duration_hns: period * 2,
        }
    } else {
        StreamMode::EventsShared {
            autoconvert,
            buffer_duration_hns: SHARED_BUFFER_HNS,
        }
    }
}

pub(super) struct AudioPriority(HANDLE);

impl AudioPriority {
    pub fn register() -> Option<Self> {
        // MMCSS applies the task to the calling thread. The guard is dropped on that thread.
        let mut task_index = 0;
        let handle = unsafe { AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut task_index) }
            .or_else(|_| {
                task_index = 0;
                unsafe { AvSetMmThreadCharacteristicsW(w!("Audio"), &mut task_index) }
            });
        match handle {
            Ok(handle) => {
                if let Err(error) = unsafe { AvSetMmThreadPriority(handle, AVRT_PRIORITY_HIGH) } {
                    eprintln!("WASAPI MMCSS priority boost unavailable: {error}");
                }
                Some(Self(handle))
            }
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
    fn shared_requests_150ms_event_driven_mode() {
        assert_eq!(shared_buffer_frames(44100), 6615);
        assert_eq!(shared_buffer_frames(48000), 7200);
        assert!(matches!(
            stream_mode(false, 100_000, false),
            StreamMode::EventsShared {
                autoconvert: false,
                buffer_duration_hns: 1_500_000,
            }
        ));
        assert!(matches!(
            stream_mode(false, 100_000, true),
            StreamMode::EventsShared {
                autoconvert: true,
                buffer_duration_hns: 1_500_000,
            }
        ));
    }

    #[test]
    fn exclusive_keeps_polling_with_two_periods() {
        assert!(matches!(
            stream_mode(true, 100_000, false),
            StreamMode::PollingExclusive {
                period_hns: 0,
                buffer_duration_hns: 200_000,
            }
        ));
    }

    #[test]
    fn process_realtime_and_timer_resolution_are_safe() {
        configure_process_realtime();
        let _timer = TimerResolution::acquire();
        let _priority = AudioPriority::register();
    }
}

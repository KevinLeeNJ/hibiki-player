use crate::model::AudioError;
use objc2_core_audio::{
    kAudioDevicePropertyAvailableNominalSampleRates, kAudioDevicePropertyDeviceUID,
    kAudioDevicePropertyHogMode, kAudioDevicePropertyNominalSampleRate,
    kAudioHardwarePropertyDevices, kAudioObjectPropertyElementMain,
    kAudioObjectPropertyScopeGlobal, kAudioObjectSystemObject, AudioObjectGetPropertyData,
    AudioObjectGetPropertyDataSize, AudioObjectHasProperty, AudioObjectID,
    AudioObjectPropertyAddress, AudioObjectPropertyElement, AudioObjectPropertyScope,
    AudioObjectPropertySelector, AudioObjectSetPropertyData,
};
use objc2_core_audio_types::AudioValueRange;
use objc2_core_foundation::{CFRetained, CFString};
use std::{
    mem,
    ptr::{null, NonNull},
};

pub(super) struct HogGuard {
    device_id: AudioObjectID,
    initial_rate: Option<f64>,
}

impl HogGuard {
    pub(super) fn acquire(device_id: AudioObjectID) -> Result<Self, AudioError> {
        let addr = global_addr(kAudioDevicePropertyHogMode);
        if !has_property(device_id, &addr) {
            return Err(AudioError(
                "Selected output device does not support CoreAudio exclusive (hog) mode".into(),
            ));
        }
        let owner: i32 = get_scalar(device_id, &addr)?;
        let my_pid = std::process::id() as i32;
        if owner != -1 && owner != my_pid {
            return Err(AudioError(
                "Output device is already in exclusive use by another process".into(),
            ));
        }
        let rate_addr = global_addr(kAudioDevicePropertyNominalSampleRate);
        let initial_rate = get_scalar::<f64>(device_id, &rate_addr).ok();
        set_scalar(device_id, &addr, &my_pid)?;
        let confirmed: i32 = get_scalar(device_id, &addr)?;
        if confirmed != my_pid {
            return Err(AudioError(
                "Failed to acquire CoreAudio exclusive (hog) mode".into(),
            ));
        }
        Ok(Self {
            device_id,
            initial_rate,
        })
    }
}

impl Drop for HogGuard {
    fn drop(&mut self) {
        if let Some(initial) = self.initial_rate {
            let rate_addr = global_addr(kAudioDevicePropertyNominalSampleRate);
            if let Ok(current) = get_scalar::<f64>(self.device_id, &rate_addr) {
                if (current - initial).abs() >= 1.0 {
                    let _ = set_scalar(self.device_id, &rate_addr, &initial);
                }
            }
        }
        let hog_addr = global_addr(kAudioDevicePropertyHogMode);
        let release: i32 = -1;
        let _ = set_scalar(self.device_id, &hog_addr, &release);
    }
}

pub(super) fn ensure_not_hogged(device_id: AudioObjectID) -> Result<(), AudioError> {
    let addr = global_addr(kAudioDevicePropertyHogMode);
    if !has_property(device_id, &addr) {
        return Ok(());
    }
    let owner: i32 = get_scalar(device_id, &addr)?;
    let my_pid = std::process::id() as i32;
    if owner != -1 && owner != my_pid {
        return Err(AudioError(
            "Output device is currently in exclusive use by another process".into(),
        ));
    }
    Ok(())
}

pub(super) fn find_audio_device_id(uid: &str) -> Result<AudioObjectID, AudioError> {
    let devices_addr = global_addr(kAudioHardwarePropertyDevices);
    let devices =
        get_vec::<AudioObjectID>(kAudioObjectSystemObject as AudioObjectID, &devices_addr)?;
    let uid_addr = global_addr(kAudioDevicePropertyDeviceUID);
    for device_id in devices {
        if let Ok(device_uid) = get_cf_string(device_id, &uid_addr) {
            if device_uid == uid {
                return Ok(device_id);
            }
        }
    }
    Err(AudioError(
        "Selected output device is unavailable in CoreAudio".into(),
    ))
}

pub(super) fn available_nominal_rates(
    device_id: AudioObjectID,
) -> Result<Vec<(f64, f64)>, AudioError> {
    let addr = global_addr(kAudioDevicePropertyAvailableNominalSampleRates);
    let ranges = get_vec::<AudioValueRange>(device_id, &addr)?;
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

fn addr(
    selector: AudioObjectPropertySelector,
    scope: AudioObjectPropertyScope,
    element: AudioObjectPropertyElement,
) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress {
        mSelector: selector,
        mScope: scope,
        mElement: element,
    }
}

fn global_addr(selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    addr(
        selector,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain,
    )
}

fn has_property(object_id: AudioObjectID, address: &AudioObjectPropertyAddress) -> bool {
    unsafe { AudioObjectHasProperty(object_id, NonNull::from(address)) }
}

fn check_status(status: i32, context: &str) -> Result<(), AudioError> {
    if status == 0 {
        Ok(())
    } else {
        Err(AudioError(format!("{context} (OSStatus {status})")))
    }
}

fn get_scalar<T: Copy>(
    object_id: AudioObjectID,
    address: &AudioObjectPropertyAddress,
) -> Result<T, AudioError> {
    let mut value = mem::MaybeUninit::<T>::zeroed();
    let mut size = mem::size_of::<T>() as u32;
    let status = unsafe {
        AudioObjectGetPropertyData(
            object_id,
            NonNull::from(address),
            0,
            null(),
            NonNull::from(&mut size),
            NonNull::from(&mut value).cast(),
        )
    };
    check_status(status, "CoreAudio property read failed")?;
    if size as usize != mem::size_of::<T>() {
        return Err(AudioError("CoreAudio property size mismatch".into()));
    }
    Ok(unsafe { value.assume_init() })
}

fn set_scalar<T>(
    object_id: AudioObjectID,
    address: &AudioObjectPropertyAddress,
    value: &T,
) -> Result<(), AudioError> {
    let size = mem::size_of::<T>() as u32;
    let status = unsafe {
        AudioObjectSetPropertyData(
            object_id,
            NonNull::from(address),
            0,
            null(),
            size,
            NonNull::from(value).cast(),
        )
    };
    check_status(status, "CoreAudio property write failed")
}

fn get_vec<T: Copy>(
    object_id: AudioObjectID,
    address: &AudioObjectPropertyAddress,
) -> Result<Vec<T>, AudioError> {
    let mut size = 0u32;
    let status = unsafe {
        AudioObjectGetPropertyDataSize(
            object_id,
            NonNull::from(address),
            0,
            null(),
            NonNull::from(&mut size),
        )
    };
    check_status(status, "CoreAudio property size failed")?;
    let count = size as usize / mem::size_of::<T>();
    if count == 0 {
        return Ok(Vec::new());
    }
    let mut items: Vec<T> = Vec::with_capacity(count);
    let ptr = NonNull::new(items.as_mut_ptr())
        .ok_or_else(|| AudioError("CoreAudio allocation failed".into()))?;
    let status = unsafe {
        AudioObjectGetPropertyData(
            object_id,
            NonNull::from(address),
            0,
            null(),
            NonNull::from(&mut size),
            ptr.cast(),
        )
    };
    check_status(status, "CoreAudio property array read failed")?;
    let actual = size as usize / mem::size_of::<T>();
    unsafe { items.set_len(actual.min(count)) };
    Ok(items)
}

fn get_cf_string(
    object_id: AudioObjectID,
    address: &AudioObjectPropertyAddress,
) -> Result<String, AudioError> {
    let mut ptr: *const CFString = null();
    let mut size = mem::size_of::<*const CFString>() as u32;
    let status = unsafe {
        AudioObjectGetPropertyData(
            object_id,
            NonNull::from(address),
            0,
            null(),
            NonNull::from(&mut size),
            NonNull::from(&mut ptr).cast(),
        )
    };
    check_status(status, "CoreAudio string property read failed")?;
    let Some(non_null) = NonNull::new(ptr.cast_mut()) else {
        return Err(AudioError("CoreAudio returned null CFString".into()));
    };
    let retained = unsafe { CFRetained::from_raw(non_null) };
    Ok(retained.to_string())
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

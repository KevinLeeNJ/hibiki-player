use crate::model::AudioError;
use objc2_core_audio::{
    kAudioDevicePropertyBufferFrameSize, kAudioDevicePropertyBufferFrameSizeRange,
    kAudioDevicePropertyDeviceIsAlive, kAudioDevicePropertyDeviceUID,
    kAudioDevicePropertyNominalSampleRate, kAudioHardwarePropertyDefaultOutputDevice,
    kAudioHardwarePropertyDevices, kAudioObjectPropertyElementMain,
    kAudioObjectPropertyScopeGlobal, kAudioObjectSystemObject, kAudioObjectUnknown,
    AudioObjectAddPropertyListener, AudioObjectGetPropertyData, AudioObjectGetPropertyDataSize,
    AudioObjectHasProperty, AudioObjectID, AudioObjectPropertyAddress, AudioObjectPropertyElement,
    AudioObjectPropertyScope, AudioObjectPropertySelector, AudioObjectRemovePropertyListener,
    AudioObjectSetPropertyData,
};
use objc2_core_audio_types::AudioValueRange;
use objc2_core_foundation::{CFRetained, CFString};
use std::{
    ffi::c_void,
    mem,
    ptr::{null, NonNull},
    sync::{Arc, Condvar, Mutex},
    time::{Duration, Instant},
};

const MAX_AUHAL_BUFFER_FRAMES: u32 = 4096;

pub(super) struct PropertyListener {
    object_id: AudioObjectID,
    address: AudioObjectPropertyAddress,
    callback_ptr: *mut Box<dyn Fn() + Send + Sync>,
}

impl PropertyListener {
    pub(super) fn register(
        object_id: AudioObjectID,
        address: AudioObjectPropertyAddress,
        callback: impl Fn() + Send + Sync + 'static,
    ) -> Result<Self, AudioError> {
        let boxed: Box<Box<dyn Fn() + Send + Sync>> = Box::new(Box::new(callback));
        let callback_ptr = Box::into_raw(boxed);
        let status = unsafe {
            AudioObjectAddPropertyListener(
                object_id,
                NonNull::from(&address),
                Some(property_listener_trampoline),
                callback_ptr.cast::<c_void>(),
            )
        };
        if status != 0 {
            unsafe { drop(Box::from_raw(callback_ptr)) };
            return Err(AudioError(format!(
                "CoreAudio property listener registration failed (OSStatus {status})"
            )));
        }
        Ok(Self {
            object_id,
            address,
            callback_ptr,
        })
    }
}

impl Drop for PropertyListener {
    fn drop(&mut self) {
        unsafe {
            let _ = AudioObjectRemovePropertyListener(
                self.object_id,
                NonNull::from(&self.address),
                Some(property_listener_trampoline),
                self.callback_ptr.cast::<c_void>(),
            );
            drop(Box::from_raw(self.callback_ptr));
        }
    }
}

unsafe extern "C-unwind" fn property_listener_trampoline(
    _object_id: AudioObjectID,
    _number_addresses: u32,
    _addresses: NonNull<AudioObjectPropertyAddress>,
    client_data: *mut c_void,
) -> i32 {
    if !client_data.is_null() {
        let callback = &*(client_data as *const Box<dyn Fn() + Send + Sync>);
        callback();
    }
    0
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

pub(super) fn default_output_device_id() -> Option<AudioObjectID> {
    let addr = global_addr(kAudioHardwarePropertyDefaultOutputDevice);
    get_scalar::<AudioObjectID>(kAudioObjectSystemObject as AudioObjectID, &addr)
        .ok()
        .filter(|&id| id != kAudioObjectUnknown)
}

pub(super) fn set_default_output_device_id(device_id: AudioObjectID) -> Result<(), AudioError> {
    let addr = global_addr(kAudioHardwarePropertyDefaultOutputDevice);
    set_scalar(kAudioObjectSystemObject as AudioObjectID, &addr, &device_id)
}

pub(super) fn all_device_ids() -> Vec<AudioObjectID> {
    let addr = global_addr(kAudioHardwarePropertyDevices);
    get_vec::<AudioObjectID>(kAudioObjectSystemObject as AudioObjectID, &addr).unwrap_or_default()
}

pub(super) fn is_device_alive(device_id: AudioObjectID) -> bool {
    let addr = global_addr(kAudioDevicePropertyDeviceIsAlive);
    if !has_property(device_id, &addr) {
        return true;
    }
    get_scalar::<u32>(device_id, &addr).is_ok_and(|alive| alive != 0)
}

pub(super) fn buffer_frame_size_range(device_id: AudioObjectID) -> Option<(u32, u32)> {
    let addr = global_addr(kAudioDevicePropertyBufferFrameSizeRange);
    if !has_property(device_id, &addr) {
        return None;
    }
    let range = get_scalar::<AudioValueRange>(device_id, &addr).ok()?;
    if !range.mMinimum.is_finite() || !range.mMaximum.is_finite() || range.mMaximum <= 0.0 {
        return None;
    }
    let min = range.mMinimum.max(1.0).round() as u32;
    let max = range.mMaximum.max(f64::from(min)).round() as u32;
    Some((min, max))
}

pub(super) fn current_buffer_frame_size(device_id: AudioObjectID) -> Option<u32> {
    let addr = global_addr(kAudioDevicePropertyBufferFrameSize);
    if !has_property(device_id, &addr) {
        return None;
    }
    get_scalar::<u32>(device_id, &addr)
        .ok()
        .filter(|&frames| frames > 0)
}

/// Choose a power-efficient CoreAudio I/O period (~10–25 ms per TN2321) scaled by sample rate
/// and clamped to the device's `kAudioDevicePropertyBufferFrameSizeRange`.
pub(super) fn target_buffer_frames(sample_rate: u32, range: Option<(u32, u32)>) -> u32 {
    let preferred = match sample_rate {
        0..=48_000 => 1024,
        48_001..=96_000 => 2048,
        _ => 4096,
    };
    let Some((min, max)) = range else {
        return preferred;
    };
    let effective_max = if min > MAX_AUHAL_BUFFER_FRAMES {
        max
    } else {
        max.min(MAX_AUHAL_BUFFER_FRAMES)
    };
    preferred.clamp(min, effective_max.max(min))
}

/// Wait via a CoreAudio property listener until `kAudioDevicePropertyNominalSampleRate` settles
/// at `target_rate` (important for USB DACs that need 100–500 ms to relock asynchronously).
pub(super) fn wait_for_nominal_sample_rate(
    device_id: AudioObjectID,
    target_rate: u32,
    timeout: Duration,
) -> Result<(), AudioError> {
    let rate_addr = global_addr(kAudioDevicePropertyNominalSampleRate);
    let target = f64::from(target_rate);
    if let Ok(current) = get_scalar::<f64>(device_id, &rate_addr) {
        if (current - target).abs() < 1.0 {
            return Ok(());
        }
    }

    let signal = Arc::new((Mutex::new(false), Condvar::new()));
    let notify = Arc::clone(&signal);
    let _listener = PropertyListener::register(device_id, rate_addr, move || {
        let (lock, cvar) = &*notify;
        if let Ok(mut changed) = lock.lock() {
            *changed = true;
            cvar.notify_all();
        }
    })?;

    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(actual) = get_scalar::<f64>(device_id, &rate_addr) {
            if (actual - target).abs() < 1.0 {
                return Ok(());
            }
        }
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            return Err(AudioError(format!(
                "Timed out waiting for CoreAudio device to lock {target_rate} Hz"
            )));
        };
        let (lock, cvar) = &*signal;
        let Ok(mut changed) = lock.lock() else {
            return Err(AudioError("CoreAudio rate listener lock poisoned".into()));
        };
        if !*changed {
            let (guard, _) = cvar
                .wait_timeout(changed, remaining)
                .map_err(|_| AudioError("CoreAudio rate listener wait failed".into()))?;
            changed = guard;
        }
        *changed = false;
    }
}

pub(super) fn global_addr(selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    addr(
        selector,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain,
    )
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

pub(super) fn has_property(object_id: AudioObjectID, address: &AudioObjectPropertyAddress) -> bool {
    unsafe { AudioObjectHasProperty(object_id, NonNull::from(address)) }
}

fn check_status(status: i32, context: &str) -> Result<(), AudioError> {
    if status == 0 {
        Ok(())
    } else {
        Err(AudioError(format!("{context} (OSStatus {status})")))
    }
}

pub(super) fn get_scalar<T: Copy>(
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

pub(super) fn set_scalar<T>(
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

pub(super) fn get_vec<T: Copy>(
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
    fn target_buffer_frames_scales_with_sample_rate_and_clamps_to_hardware_range() {
        assert_eq!(target_buffer_frames(44_100, None), 1024);
        assert_eq!(target_buffer_frames(48_000, None), 1024);
        assert_eq!(target_buffer_frames(88_200, None), 2048);
        assert_eq!(target_buffer_frames(96_000, None), 2048);
        assert_eq!(target_buffer_frames(192_000, None), 4096);
        assert_eq!(target_buffer_frames(384_000, None), 4096);

        // Clamps to narrow hardware ranges and caps at AUHAL's 4096-frame ceiling.
        assert_eq!(target_buffer_frames(192_000, Some((64, 2048))), 2048);
        assert_eq!(target_buffer_frames(44_100, Some((2048, 8192))), 2048);
        assert_eq!(target_buffer_frames(192_000, Some((128, 8192))), 4096);
    }
}

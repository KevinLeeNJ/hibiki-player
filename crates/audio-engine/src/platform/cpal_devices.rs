use super::{DeviceError, OutputDevice};
use cpal::traits::{DeviceTrait, HostTrait};

pub(super) fn list(host: &cpal::Host) -> Result<Vec<OutputDevice>, DeviceError> {
    // CoreAudio can report `kAudioObjectUnknown` for the system default output device while the
    // sole output device is held in exclusive (hog) mode. Ignore default lookup errors so device
    // enumeration still succeeds.
    let default_id = host
        .default_output_device()
        .and_then(|device| device.id().ok());
    let mut devices = Vec::new();
    for device in host.output_devices()? {
        let Ok(id) = device.id() else {
            continue;
        };
        let Ok(description) = device.description() else {
            continue;
        };
        devices.push(OutputDevice {
            id: id.to_string(),
            name: description.name().to_owned(),
            is_default: default_id.as_ref() == Some(&id),
        });
    }
    Ok(devices)
}

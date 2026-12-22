mod cpal_devices;
use cpal::traits::{DeviceTrait, HostTrait};

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as host;
#[cfg(target_os = "windows")]
pub(crate) use windows::{configure_decode_thread_priority, WindowsOutput};

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos as host;
#[cfg(target_os = "macos")]
pub(crate) use macos::{configure_decode_thread_priority, MacosOutput};

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub(crate) fn configure_decode_thread_priority() {}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod other;
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
use other as host;

pub struct OutputDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug)]
pub struct DeviceError(String);

impl std::fmt::Display for DeviceError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for DeviceError {}

impl From<cpal::Error> for DeviceError {
    fn from(error: cpal::Error) -> Self {
        Self(error.to_string())
    }
}

pub fn list_output_devices() -> Result<Vec<OutputDevice>, DeviceError> {
    let host = host::audio_host()?;
    cpal_devices::list(&host)
}

pub(super) fn explicit_device_id(id: Option<&str>) -> Option<&str> {
    id.filter(|id| !id.is_empty() && *id != "default" && *id != "auto")
}

pub(crate) fn output_device(id: Option<&str>) -> Result<cpal::Device, crate::model::AudioError> {
    let host = host::audio_host()?;
    if let Some(id) = explicit_device_id(id) {
        for device in host.output_devices()? {
            if device.id()?.to_string() == id {
                return Ok(device);
            }
        }
        return Err(crate::model::AudioError(
            "Selected output device is unavailable".into(),
        ));
    }
    host.default_output_device()
        .ok_or_else(|| crate::model::AudioError("No default output device".into()))
}

#[cfg(test)]
mod tests {
    use super::explicit_device_id;

    #[test]
    fn explicit_device_id_treats_default_and_auto_as_system_default() {
        assert_eq!(explicit_device_id(None), None);
        assert_eq!(explicit_device_id(Some("")), None);
        assert_eq!(explicit_device_id(Some("default")), None);
        assert_eq!(explicit_device_id(Some("auto")), None);
        assert_eq!(
            explicit_device_id(Some("BuiltInSpeaker")),
            Some("BuiltInSpeaker")
        );
    }
}

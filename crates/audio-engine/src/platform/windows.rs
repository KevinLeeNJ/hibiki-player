pub(super) fn audio_host() -> Result<cpal::Host, cpal::Error> {
    cpal::host_from_id(cpal::HostId::Wasapi)
}

mod cpal_shared;
mod format;
mod pcm;
mod render_schedule;

use crate::{
    model::{AudioError, OutputBackend},
    output::{Clock, Frame},
};
use ringbuf::{traits::Split, HeapProd, HeapRb};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
};
use wasapi::{AudioClient, DeviceEnumerator, DeviceEventCallbacks, Direction, Role, WaveFormat};

pub(crate) enum WindowsOutput {
    WasapiShared { _stream: WasapiOutput },
    WasapiExclusive { _stream: WasapiOutput },
    CpalShared { _stream: cpal::Stream },
}

impl WindowsOutput {
    pub fn open(
        id: Option<&str>,
        rate: Option<u32>,
        exclusive: bool,
        clock: Arc<Clock>,
    ) -> Result<(Self, HeapProd<Frame>, u32), AudioError> {
        render_schedule::configure_process_realtime();
        if !exclusive && std::env::var("FEISHIN_WINDOWS_SHARED_OUTPUT").as_deref() == Ok("cpal") {
            let (stream, producer, rate) = cpal_shared::open(id, rate, clock)?;
            return Ok((Self::CpalShared { _stream: stream }, producer, rate));
        }
        let (stream, producer, rate) = WasapiOutput::open(id, rate, exclusive, clock)?;
        let output = if exclusive {
            Self::WasapiExclusive { _stream: stream }
        } else {
            Self::WasapiShared { _stream: stream }
        };
        Ok((output, producer, rate))
    }

    pub fn backend(&self) -> OutputBackend {
        match self {
            Self::WasapiShared { .. } => OutputBackend::WasapiShared,
            Self::WasapiExclusive { .. } => OutputBackend::WasapiExclusive,
            Self::CpalShared { .. } => OutputBackend::CpalShared,
        }
    }
}

pub(crate) struct WasapiOutput {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl WasapiOutput {
    pub fn open(
        id: Option<&str>,
        rate: Option<u32>,
        exclusive: bool,
        clock: Arc<Clock>,
    ) -> Result<(Self, HeapProd<Frame>, u32), AudioError> {
        let id = id.map(str::to_owned);
        let stop = Arc::new(AtomicBool::new(false));
        let stopping = stop.clone();
        let (ready, result) = mpsc::sync_channel(1);
        let thread = thread::Builder::new()
            .name("wasapi-output".into())
            .spawn(move || {
                let outcome = run(id.as_deref(), rate, exclusive, &clock, &stopping, &ready);
                if let Err(error) = outcome {
                    clock.failed.store(true, Ordering::Release);
                    let _ = ready.send(Err(error));
                }
            })
            .map_err(|error| AudioError(error.to_string()))?;
        let stream = Self {
            stop,
            thread: Some(thread),
        };
        let (producer, rate) = result
            .recv()
            .map_err(|error| AudioError(error.to_string()))??;
        Ok((stream, producer, rate))
    }
}

impl Drop for WasapiOutput {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            if thread.join().is_err() {
                eprintln!("WASAPI output thread panicked");
            }
        }
    }
}

struct ComApartment;
impl Drop for ComApartment {
    fn drop(&mut self) {
        wasapi::deinitialize();
    }
}

fn run(
    id: Option<&str>,
    rate: Option<u32>,
    exclusive: bool,
    clock: &Arc<Clock>,
    stop: &AtomicBool,
    ready: &mpsc::SyncSender<Result<(HeapProd<Frame>, u32), AudioError>>,
) -> Result<(), AudioError> {
    wasapi::initialize_mta()
        .ok()
        .map_err(|error| AudioError(error.to_string()))?;
    let _apartment = ComApartment;
    let enumerator = DeviceEnumerator::new()?;
    let device = open_device(&enumerator, id)?;
    let _notification = if explicit_device(id).is_none() {
        let endpoint = device.get_id()?;
        let clock = clock.clone();
        let mut callbacks = DeviceEventCallbacks::new();
        callbacks.set_default_device_callback(move |direction, role, id| {
            if direction == Direction::Render
                && role == Role::Console
                && id.as_deref() != Some(&endpoint)
            {
                clock.route_changed.store(true, Ordering::Release);
            }
        });
        match enumerator.register_notification_callback(callbacks) {
            Ok(registration) => Some(registration),
            Err(error) => {
                eprintln!("WASAPI default device notifications unavailable: {error}");
                None
            }
        }
    } else {
        None
    };
    let (client, format) = initialize_client(device.get_iaudioclient()?, rate, exclusive)?;
    let event = if exclusive {
        None
    } else {
        Some(client.set_get_eventhandle()?)
    };
    let rate = format.get_samplespersec();
    let (producer, mut consumer) = HeapRb::new(decoded_buffer_frames(rate, exclusive)).split();
    let mut buffer = pcm::Buffer::new(&format, &client, exclusive)?;
    clock
        .endpoint_buffer_frames
        .store(buffer.capacity(), Ordering::Relaxed);
    let render_client = client.get_audiorenderclient()?;
    let _priority = render_schedule::AudioPriority::register();
    let _timer = exclusive.then(render_schedule::TimerResolution::acquire);
    buffer.write(&client, &render_client, &mut consumer, clock)?;
    client.start_stream()?;
    ready
        .send(Ok((producer, rate)))
        .map_err(|error| AudioError(error.to_string()))?;
    while !stop.load(Ordering::Acquire) {
        if let Some(event) = &event {
            match event.wait_for_event(50) {
                Ok(()) | Err(wasapi::WasapiError::EventTimeout) => {}
                Err(error) => return Err(error.into()),
            }
        } else {
            render_schedule::wait(true);
        }
        if stop.load(Ordering::Acquire) {
            break;
        }
        buffer.write(&client, &render_client, &mut consumer, clock)?;
    }
    client.stop_stream()?;
    Ok(())
}

fn decoded_buffer_frames(rate: u32, exclusive: bool) -> usize {
    // Keep decoded PCM ahead of scheduling, DPC, or IO stalls. WASAPI's endpoint buffer
    // still controls device latency.
    let buffered_ms = if exclusive { 200 } else { 500 };
    rate as usize * buffered_ms / 1000
}

fn initialize_client(
    mut client: AudioClient,
    rate: Option<u32>,
    exclusive: bool,
) -> Result<(AudioClient, WaveFormat), AudioError> {
    let (format, autoconvert) = format::select(&client, rate, exclusive)?;
    let rate = format.get_samplespersec();
    let period = if exclusive {
        client.get_device_period()?.0
    } else {
        0
    };
    let mode = render_schedule::stream_mode(exclusive, period, autoconvert);
    client
        .initialize_client(&format, Direction::Render, mode, None)
        .map_err(|error| {
            AudioError(format!(
                "WASAPI {} at {rate} Hz: {error}",
                if exclusive { "exclusive" } else { "shared" }
            ))
        })?;
    Ok((client, format))
}

fn explicit_device(id: Option<&str>) -> Option<&str> {
    id.filter(|id| !id.is_empty() && *id != "auto" && *id != "default")
}

fn open_device(
    enumerator: &DeviceEnumerator,
    id: Option<&str>,
) -> Result<wasapi::Device, AudioError> {
    Ok(match explicit_device(id) {
        Some(id) => {
            let parsed = id.parse::<cpal::DeviceId>()?;
            enumerator.get_device(parsed.id())?
        }
        None => enumerator.get_default_device(Direction::Render)?,
    })
}

impl From<wasapi::WasapiError> for AudioError {
    fn from(error: wasapi::WasapiError) -> Self {
        Self(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{gain::GainRamp, output::render};
    use ringbuf::traits::Producer;

    #[test]
    fn shared_output_survives_150ms_without_decoding() {
        let rate = 44100;
        let capacity = decoded_buffer_frames(rate, false);
        let (mut producer, mut consumer) = HeapRb::new(capacity).split();
        let frame = Frame {
            generation: 1,
            position: 1.0,
            samples: [0.25; 2],
        };
        assert_eq!(
            producer.push_iter(std::iter::repeat_n(frame, capacity)),
            capacity
        );
        let clock = Clock::default();
        clock.begin(1, 0.0);
        clock.started.store(true, Ordering::Release);
        clock.gain.store(1.0_f64.to_bits(), Ordering::Release);
        let mut ramp = GainRamp::default();
        let mut packet = vec![0.0_f32; rate as usize / 100 * 2];
        for _ in 0..15 {
            render(&mut packet, 2, rate, &mut consumer, &clock, &mut ramp);
        }
        assert!(packet.iter().all(|&sample| sample == 0.25));
        assert_eq!(clock.underruns.load(Ordering::Acquire), 0);
        assert_eq!(decoded_buffer_frames(rate, true), 8820);
    }
}

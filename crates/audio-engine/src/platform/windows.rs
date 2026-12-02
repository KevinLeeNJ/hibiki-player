pub(super) fn audio_host() -> Result<cpal::Host, cpal::Error> {
    cpal::host_from_id(cpal::HostId::Wasapi)
}

mod cpal_shared;
mod format;
mod pcm;
mod render_schedule;

use crate::{
    model::{AudioError, OutputBackend},
    output::Clock,
    pcm_buffer::{decoded_buffer_frames, pcm_channel, PcmProducer},
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
};
use wasapi::{AudioClient, DeviceEnumerator, DeviceEventCallbacks, Direction, Role, WaveFormat};

pub(crate) fn configure_decode_thread_priority() {
    render_schedule::configure_decode_thread_priority();
}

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
        output_id: u64,
    ) -> Result<(Self, PcmProducer, u32), AudioError> {
        render_schedule::configure_process_realtime();
        if !exclusive && std::env::var("FEISHIN_WINDOWS_SHARED_OUTPUT").as_deref() == Ok("cpal") {
            let (stream, producer, rate) = cpal_shared::open(id, rate, clock, output_id)?;
            return Ok((Self::CpalShared { _stream: stream }, producer, rate));
        }
        let (stream, producer, rate) = WasapiOutput::open(id, rate, exclusive, clock, output_id)?;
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
        output_id: u64,
    ) -> Result<(Self, PcmProducer, u32), AudioError> {
        let id = id.map(str::to_owned);
        let stop = Arc::new(AtomicBool::new(false));
        let stopping = stop.clone();
        let (ready, result) = mpsc::sync_channel(1);
        let thread = thread::Builder::new()
            .name("wasapi-output".into())
            .spawn(move || {
                let outcome = run(
                    id.as_deref(),
                    rate,
                    exclusive,
                    &clock,
                    output_id,
                    &stopping,
                    &ready,
                );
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
    output_id: u64,
    stop: &AtomicBool,
    ready: &mpsc::SyncSender<Result<(PcmProducer, u32), AudioError>>,
) -> Result<(), AudioError> {
    wasapi::initialize_mta()
        .ok()
        .map_err(|error| AudioError(error.to_string()))?;
    let _apartment = ComApartment;
    let enumerator = DeviceEnumerator::new()?;
    let device = open_device(&enumerator, id)?;
    let _notification = if crate::platform::explicit_device_id(id).is_none() {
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
    let (client, format, event) = initialize_client(&device, rate, exclusive)?;
    let rate = format.get_samplespersec();
    let (producer, mut consumer) = pcm_channel(
        decoded_buffer_frames(rate),
        Arc::clone(&clock.producer_signal),
        output_id,
    );
    let mode = pcm::BufferMode::from_flags(exclusive, event.is_some());
    let mut buffer = pcm::Buffer::new(&format, &client, mode)?;
    clock
        .endpoint_buffer_frames
        .store(buffer.capacity(), Ordering::Relaxed);
    let render_client = client.get_audiorenderclient()?;
    let _priority = render_schedule::AudioPriority::register();
    let _timer = event
        .is_none()
        .then(render_schedule::TimerResolution::acquire);
    buffer.write(&client, &render_client, &mut consumer, clock)?;
    client.start_stream()?;
    ready
        .send(Ok((producer, rate)))
        .map_err(|error| AudioError(error.to_string()))?;
    while !stop.load(Ordering::Acquire) {
        if let Some(event) = &event {
            match event.wait_for_event(50) {
                Ok(()) => {}
                Err(wasapi::WasapiError::EventTimeout) => {
                    if mode == pcm::BufferMode::ExclusiveEventDriven {
                        continue;
                    }
                }
                Err(error) => return Err(error.into()),
            }
        } else {
            render_schedule::wait_polling();
        }
        if stop.load(Ordering::Acquire) {
            break;
        }
        buffer.write(&client, &render_client, &mut consumer, clock)?;
    }
    client.stop_stream()?;
    Ok(())
}

fn initialize_client(
    device: &wasapi::Device,
    rate: Option<u32>,
    exclusive: bool,
) -> Result<(AudioClient, WaveFormat, Option<wasapi::Handle>), AudioError> {
    let mut client = device.get_iaudioclient()?;
    let (format, autoconvert) = format::select(&client, rate, exclusive)?;
    let rate = format.get_samplespersec();
    if !exclusive {
        let mode = render_schedule::stream_mode(false, 0, autoconvert);
        client
            .initialize_client(&format, Direction::Render, mode, None)
            .map_err(|error| AudioError(format!("WASAPI shared at {rate} Hz: {error}")))?;
        let event = client.set_get_eventhandle()?;
        return Ok((client, format, Some(event)));
    }
    let default_period = client.get_device_period()?.0;
    match initialize_exclusive_events(device, client, &format, default_period) {
        Ok((client, event)) => Ok((client, format, Some(event))),
        Err(event_error) => {
            eprintln!(
                "WASAPI exclusive event-driven mode unavailable at {rate} Hz ({event_error}); falling back to polling mode"
            );
            let mut fallback = device.get_iaudioclient()?;
            let mode = render_schedule::exclusive_polling_mode(default_period);
            fallback
                .initialize_client(&format, Direction::Render, mode, None)
                .map_err(|error| {
                    AudioError(format!(
                        "WASAPI exclusive at {rate} Hz: {error} (event mode: {event_error})"
                    ))
                })?;
            Ok((fallback, format, None))
        }
    }
}

fn initialize_exclusive_events(
    device: &wasapi::Device,
    client: AudioClient,
    format: &WaveFormat,
    default_period: i64,
) -> Result<(AudioClient, wasapi::Handle), wasapi::WasapiError> {
    let target_period = render_schedule::exclusive_event_period_hns(default_period);
    match try_exclusive_events_period(device, client, format, target_period) {
        Ok(initialized) => Ok(initialized),
        Err(error) if target_period != default_period => {
            let retry_client = device.get_iaudioclient()?;
            try_exclusive_events_period(device, retry_client, format, default_period)
                .map_err(|_| error)
        }
        Err(error) => Err(error),
    }
}

fn try_exclusive_events_period(
    device: &wasapi::Device,
    mut client: AudioClient,
    format: &WaveFormat,
    period_hns: i64,
) -> Result<(AudioClient, wasapi::Handle), wasapi::WasapiError> {
    let mode = wasapi::StreamMode::EventsExclusive { period_hns };
    match client.initialize_client(format, Direction::Render, mode, None) {
        Ok(()) => {}
        Err(ref error) if render_schedule::is_buffer_size_not_aligned(error) => {
            let aligned_frames = client.get_buffer_size()?;
            let aligned_hns =
                render_schedule::aligned_period_hns(aligned_frames, format.get_samplespersec());
            drop(client);
            client = device.get_iaudioclient()?;
            client.initialize_client(
                format,
                Direction::Render,
                wasapi::StreamMode::EventsExclusive {
                    period_hns: aligned_hns,
                },
                None,
            )?;
        }
        Err(error) => return Err(error),
    }
    let event = client.set_get_eventhandle()?;
    Ok((client, event))
}

fn open_device(
    enumerator: &DeviceEnumerator,
    id: Option<&str>,
) -> Result<wasapi::Device, AudioError> {
    Ok(match crate::platform::explicit_device_id(id) {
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

    #[test]
    fn shared_output_survives_three_seconds_without_decoding() {
        let rate = 44100;
        let capacity = decoded_buffer_frames(rate);
        let clock = Clock::default();
        let (mut producer, mut consumer) =
            pcm_channel(capacity, Arc::clone(&clock.producer_signal), 1);
        let chunk = [[0.25; 2]; 1024];
        let mut pushed = 0;
        while pushed < capacity {
            let take = (capacity - pushed).min(chunk.len());
            assert_eq!(
                producer.try_push_segment(&chunk[..take], 1, 0.0, 1.0 / f64::from(rate)),
                take
            );
            pushed += take;
        }
        clock.begin(1, 0.0);
        clock.started.store(true, Ordering::Release);
        clock.gain.store(1.0_f64.to_bits(), Ordering::Release);
        let mut ramp = GainRamp::default();
        let mut packet = vec![0.0_f32; rate as usize / 100 * 2];
        for _ in 0..300 {
            render(&mut packet, 2, rate, &mut consumer, &clock, &mut ramp);
        }
        assert!(packet.iter().all(|&sample| sample == 0.25));
        assert_eq!(clock.underruns.load(Ordering::Acquire), 0);
    }
}

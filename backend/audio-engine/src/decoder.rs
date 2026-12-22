use crate::{model::AudioError, replay_gain::Tags};
use symphonia::core::{
    audio::{AudioBufferRef, SampleBuffer, SignalSpec},
    codecs::{Decoder, DecoderOptions, CODEC_TYPE_ALAC, CODEC_TYPE_NULL},
    errors::Error,
    formats::{FormatOptions, FormatReader, SeekMode, SeekTo, Track},
    io::{MediaSource, MediaSourceStream},
    meta::MetadataOptions,
    probe::Hint,
    units::{Time, TimeBase},
};

const MAX_CONSECUTIVE_DECODE_ERRORS: usize = 64;
const MPA_SPEC_MISMATCH_ERROR: &str = "mpa: invalid audio buffer signal spec for packet";

pub struct DecoderStream {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    pub rate: u32,
    pub duration: f64,
    pub replay_gain: Tags,
    time_base: TimeBase,
    output: PacketOutput,
    consecutive_decode_errors: usize,
    decoded_any_packet: bool,
    last_decode_error: Option<AudioError>,
}

struct PacketOutput {
    discard_until: f64,
    sample_buf: Option<SampleBuffer<f32>>,
    sample_buf_capacity: usize,
    sample_buf_spec: Option<SignalSpec>,
    frames: Vec<[f32; 2]>,
}

impl PacketOutput {
    fn new(discard_until: f64) -> Self {
        Self {
            discard_until,
            sample_buf: None,
            sample_buf_capacity: 0,
            sample_buf_spec: None,
            frames: Vec::new(),
        }
    }

    fn reset(&mut self, discard_until: f64) {
        self.discard_until = discard_until;
        self.sample_buf = None;
        self.sample_buf_capacity = 0;
        self.sample_buf_spec = None;
    }

    fn copy_packet(
        &mut self,
        decoded: AudioBufferRef<'_>,
        packet_ts: u64,
        time_base: TimeBase,
        rate: u32,
    ) -> Result<bool, AudioError> {
        let spec = *decoded.spec();
        let channels = spec.channels.count();
        if channels == 0 || channels > 2 {
            return Err(AudioError(
                "Multichannel audio requires server stereo transcoding".into(),
            ));
        }
        if spec.rate != rate {
            return Err(AudioError(
                "Midstream sample rate changes are unsupported".into(),
            ));
        }
        let capacity = decoded.capacity();
        if self.sample_buf.is_none()
            || capacity > self.sample_buf_capacity
            || self.sample_buf_spec != Some(spec)
        {
            self.sample_buf = Some(SampleBuffer::<f32>::new(capacity as u64, spec));
            self.sample_buf_capacity = capacity;
            self.sample_buf_spec = Some(spec);
        }
        let buffer = self.sample_buf.as_mut().expect("initialized sample buffer");
        buffer.copy_interleaved_ref(decoded);
        let skip = if self.discard_until > 0.0 {
            samples_before_seek(time_base, packet_ts, self.discard_until, rate)
        } else {
            0
        };
        self.frames.clear();
        let interleaved = buffer.samples();
        let total_frames = interleaved.len() / channels;
        if skip < total_frames {
            self.discard_until = 0.0;
        }
        self.frames.reserve(total_frames.saturating_sub(skip));
        for samples in interleaved.chunks_exact(channels).skip(skip) {
            let left = samples[0];
            let right = samples[channels - 1];
            if !left.is_finite() || !right.is_finite() {
                return Err(AudioError("Non-finite audio samples".into()));
            }
            self.frames.push([left, right]);
        }
        Ok(!self.frames.is_empty())
    }
}

impl DecoderStream {
    pub fn open(source: Box<dyn MediaSource>, start: f64) -> Result<Self, AudioError> {
        Self::open_with_hint(source, start, &Hint::new())
    }

    pub fn open_with_hint(
        source: Box<dyn MediaSource>,
        start: f64,
        hint: &Hint,
    ) -> Result<Self, AudioError> {
        let stream = MediaSourceStream::new(source, Default::default());
        let options = FormatOptions {
            enable_gapless: true,
            ..Default::default()
        };
        let mut probed = symphonia::default::get_probe()
            .format(hint, stream, &options, &MetadataOptions::default())
            .map_err(decode_error)?;
        let mut format = probed.format;
        let tags = Tags::from_metadata(format.metadata());
        let replay_gain = probed
            .metadata
            .get()
            .map_or(tags, |meta| tags.or(Tags::from_metadata(meta)));
        let opened = open_track_decoder(&*format)?;
        if start > 0.0 {
            seek_to(&mut *format, start, opened.track_id)?;
        }
        Ok(Self {
            format,
            decoder: opened.decoder,
            track_id: opened.track_id,
            rate: opened.rate,
            duration: opened.duration,
            replay_gain,
            time_base: opened.time_base,
            output: PacketOutput::new(start),
            consecutive_decode_errors: 0,
            decoded_any_packet: false,
            last_decode_error: None,
        })
    }

    pub fn next(&mut self) -> Result<Option<&[[f32; 2]]>, AudioError> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(packet) => packet,
                Err(Error::ResetRequired) => {
                    self.handle_format_reset()?;
                    continue;
                }
                Err(Error::IoError(error)) if error.kind() == std::io::ErrorKind::UnexpectedEof => {
                    if !self.decoded_any_packet {
                        if let Some(error) = self.last_decode_error.take() {
                            return Err(error);
                        }
                    }
                    return Ok(None);
                }
                Err(error) => return Err(decode_error(error)),
            };
            drain_metadata(&mut *self.format);
            if packet.track_id() != self.track_id {
                continue;
            }
            let packet_ts = packet.ts();
            match self.decoder.decode(&packet) {
                Ok(decoded) => {
                    self.consecutive_decode_errors = 0;
                    self.decoded_any_packet = true;
                    self.last_decode_error = None;
                    if self
                        .output
                        .copy_packet(decoded, packet_ts, self.time_base, self.rate)?
                    {
                        return Ok(Some(&self.output.frames));
                    }
                }
                Err(Error::DecodeError(message)) if message == MPA_SPEC_MISMATCH_ERROR => {
                    if self.try_decode_after_spec_change(&packet, packet_ts)? {
                        return Ok(Some(&self.output.frames));
                    }
                }
                Err(Error::DecodeError(message)) => {
                    self.record_recoverable_error(Error::DecodeError(message))?;
                }
                Err(Error::IoError(error)) => {
                    self.record_recoverable_error(Error::IoError(error))?;
                }
                Err(Error::ResetRequired) => {
                    self.decoder.reset();
                    self.record_recoverable_error(Error::ResetRequired)?;
                }
                Err(error) => return Err(decode_error(error)),
            }
        }
    }

    pub fn seek(&mut self, position: f64) -> Result<(), AudioError> {
        seek_to(&mut *self.format, position, self.track_id)?;
        self.decoder.reset();
        self.output.discard_until = position;
        self.consecutive_decode_errors = 0;
        self.last_decode_error = None;
        Ok(())
    }

    fn handle_format_reset(&mut self) -> Result<(), AudioError> {
        let opened = open_track_decoder(&*self.format)?;
        if opened.rate != self.rate {
            return Err(AudioError(
                "Midstream sample rate changes are unsupported".into(),
            ));
        }
        self.track_id = opened.track_id;
        self.decoder = opened.decoder;
        self.time_base = opened.time_base;
        self.output.reset(0.0);
        self.consecutive_decode_errors = 0;
        Ok(())
    }

    fn try_decode_after_spec_change(
        &mut self,
        packet: &symphonia::core::formats::Packet,
        packet_ts: u64,
    ) -> Result<bool, AudioError> {
        let params = self.decoder.codec_params().clone();
        let Ok(mut replacement) =
            symphonia::default::get_codecs().make(&params, &DecoderOptions::default())
        else {
            self.record_recoverable_error(Error::DecodeError(MPA_SPEC_MISMATCH_ERROR))?;
            return Ok(false);
        };
        let emitted = match replacement.decode(packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let channels = spec.channels.count();
                if spec.rate == self.rate && (1..=2).contains(&channels) {
                    let emitted =
                        self.output
                            .copy_packet(decoded, packet_ts, self.time_base, self.rate)?;
                    Some(emitted)
                } else {
                    None
                }
            }
            Err(_) => None,
        };
        if let Some(emitted) = emitted {
            self.decoder = replacement;
            self.consecutive_decode_errors = 0;
            self.decoded_any_packet = true;
            self.last_decode_error = None;
            return Ok(emitted);
        }
        self.record_recoverable_error(Error::DecodeError(MPA_SPEC_MISMATCH_ERROR))?;
        Ok(false)
    }

    fn record_recoverable_error(&mut self, error: Error) -> Result<(), AudioError> {
        self.consecutive_decode_errors += 1;
        let audio_error = decode_error(error);
        eprintln!(
            "Skipping corrupt audio packet ({}/{}): {}",
            self.consecutive_decode_errors, MAX_CONSECUTIVE_DECODE_ERRORS, audio_error
        );
        if self.consecutive_decode_errors >= MAX_CONSECUTIVE_DECODE_ERRORS {
            return Err(audio_error);
        }
        self.last_decode_error = Some(audio_error);
        Ok(())
    }
}

fn select_track(format: &dyn FormatReader) -> Result<&Track, AudioError> {
    format
        .default_track()
        .filter(|track| track.codec_params.codec != CODEC_TYPE_NULL)
        .or_else(|| {
            format
                .tracks()
                .iter()
                .find(|track| track.codec_params.codec != CODEC_TYPE_NULL)
        })
        .ok_or_else(|| AudioError("No supported audio track".into()))
}

struct OpenedTrack {
    track_id: u32,
    decoder: Box<dyn Decoder>,
    rate: u32,
    duration: f64,
    time_base: TimeBase,
}

fn open_track_decoder(format: &dyn FormatReader) -> Result<OpenedTrack, AudioError> {
    let track = select_track(format)?;
    let track_id = track.id;
    let decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(decode_error)?;
    let rate = if track.codec_params.codec == CODEC_TYPE_ALAC {
        // The decoder initializes its signal from the ALAC magic cookie.
        // The MP4 sample-entry rate may be truncated above 65,535 Hz.
        decoder.last_decoded().spec().rate
    } else {
        track
            .codec_params
            .sample_rate
            .ok_or_else(|| AudioError("Unknown audio sample rate".into()))?
    };
    if rate == 0 {
        return Err(AudioError("Invalid zero audio sample rate".into()));
    }
    let duration = track
        .codec_params
        .n_frames
        .map(|frames| frames as f64 / f64::from(rate))
        .unwrap_or(0.0);
    let time_base = track
        .codec_params
        .time_base
        .unwrap_or_else(|| TimeBase::new(1, rate));
    Ok(OpenedTrack {
        track_id,
        decoder,
        rate,
        duration,
        time_base,
    })
}

fn drain_metadata(format: &mut dyn FormatReader) {
    while !format.metadata().is_latest() {
        format.metadata().pop();
    }
}

fn seek_to(format: &mut dyn FormatReader, start: f64, track_id: u32) -> Result<(), AudioError> {
    format
        .seek(
            SeekMode::Coarse,
            SeekTo::Time {
                time: Time::from(start),
                track_id: Some(track_id),
            },
        )
        .map_err(decode_error)?;
    Ok(())
}

fn decode_error(error: Error) -> AudioError {
    AudioError(format!("Audio decode failed: {error}"))
}

fn samples_before_seek(base: TimeBase, timestamp: u64, seek: f64, rate: u32) -> usize {
    let time = base.calc_time(timestamp);
    let packet_position = time.seconds as f64 + time.frac;
    ((seek - packet_position) * f64::from(rate))
        .round()
        .max(0.0) as usize
}

#[cfg(test)]
#[path = "decoder_tests.rs"]
mod tests;

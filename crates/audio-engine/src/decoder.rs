use crate::{model::AudioError, replay_gain::Tags};
use symphonia::core::{
    audio::SampleBuffer,
    codecs::{Decoder, DecoderOptions, CODEC_TYPE_ALAC},
    errors::Error,
    formats::{FormatOptions, FormatReader, SeekMode, SeekTo},
    io::{MediaSource, MediaSourceStream},
    meta::MetadataOptions,
    probe::Hint,
    units::{Time, TimeBase},
};

pub struct DecoderStream {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    pub rate: u32,
    pub duration: f64,
    pub replay_gain: Tags,
    discard_until: f64,
    time_base: TimeBase,
    sample_buf: Option<SampleBuffer<f32>>,
    sample_buf_capacity: usize,
    output_buf: Vec<[f32; 2]>,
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
        let track = format
            .default_track()
            .ok_or_else(|| AudioError("No supported audio track".into()))?;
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
        let duration = track
            .codec_params
            .n_frames
            .map(|frames| frames as f64 / f64::from(rate))
            .unwrap_or(0.0);
        if rate == 0 {
            return Err(AudioError("Invalid zero audio sample rate".into()));
        }
        let time_base = track
            .codec_params
            .time_base
            .unwrap_or_else(|| TimeBase::new(1, rate));
        if start > 0.0 {
            seek_to(&mut *format, start, track_id)?;
        }
        Ok(Self {
            format,
            decoder,
            track_id,
            rate,
            duration,
            replay_gain,
            discard_until: start,
            time_base,
            sample_buf: None,
            sample_buf_capacity: 0,
            output_buf: Vec::new(),
        })
    }

    pub fn next(&mut self) -> Result<Option<&[[f32; 2]]>, AudioError> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(packet) => packet,
                Err(Error::IoError(error)) if error.kind() == std::io::ErrorKind::UnexpectedEof => {
                    return Ok(None)
                }
                Err(error) => return Err(decode_error(error)),
            };
            if packet.track_id() != self.track_id {
                continue;
            }
            let decoded = self.decoder.decode(&packet).map_err(decode_error)?;
            let spec = *decoded.spec();
            let channels = spec.channels.count();
            if channels == 0 || channels > 2 {
                return Err(AudioError(
                    "Multichannel audio requires server stereo transcoding".into(),
                ));
            }
            if spec.rate != self.rate {
                return Err(AudioError(
                    "Midstream sample rate changes are unsupported".into(),
                ));
            }
            let capacity = decoded.capacity();
            if self.sample_buf.is_none() || capacity > self.sample_buf_capacity {
                self.sample_buf = Some(SampleBuffer::<f32>::new(capacity as u64, spec));
                self.sample_buf_capacity = capacity;
            }
            let buffer = self.sample_buf.as_mut().expect("initialized sample buffer");
            buffer.copy_interleaved_ref(decoded);
            let skip =
                samples_before_seek(self.time_base, packet.ts(), self.discard_until, self.rate);
            self.output_buf.clear();
            let interleaved = buffer.samples();
            self.output_buf.reserve(interleaved.len() / channels);
            for samples in interleaved.chunks_exact(channels).skip(skip) {
                let left = samples[0];
                let right = samples[channels - 1];
                if !left.is_finite() || !right.is_finite() {
                    return Err(AudioError("Non-finite audio samples".into()));
                }
                self.output_buf.push([left, right]);
            }
            if !self.output_buf.is_empty() {
                return Ok(Some(&self.output_buf));
            }
        }
    }

    pub fn seek(&mut self, position: f64) -> Result<(), AudioError> {
        seek_to(&mut *self.format, position, self.track_id)?;
        self.decoder.reset();
        self.discard_until = position;
        Ok(())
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
mod tests {
    use super::*;
    use std::io::Cursor;

    fn wav_bytes(frames: usize, rate: u32) -> Vec<u8> {
        let data = frames as u32 * 4;
        let mut bytes = Vec::new();
        bytes.extend(b"RIFF");
        bytes.extend((data + 36).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16_u32.to_le_bytes());
        bytes.extend(1_u16.to_le_bytes());
        bytes.extend(2_u16.to_le_bytes());
        bytes.extend(rate.to_le_bytes());
        bytes.extend((rate * 4).to_le_bytes());
        bytes.extend(4_u16.to_le_bytes());
        bytes.extend(16_u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(data.to_le_bytes());
        bytes.resize(bytes.len() + data as usize, 0);
        bytes
    }

    #[test]
    fn open_with_hint_decodes_valid_wav_cursor() {
        let mut hint = Hint::new();
        hint.mime_type("audio/wav").with_extension("wav");
        let mut decoder = DecoderStream::open_with_hint(
            Box::new(Cursor::new(wav_bytes(4800, 48000))),
            0.0,
            &hint,
        )
        .unwrap();
        assert_eq!(decoder.rate, 48000);
        assert!(decoder.next().unwrap().is_some());
    }

    #[test]
    fn seek_uses_container_time_base_instead_of_assuming_sample_ticks() {
        assert_eq!(
            samples_before_seek(TimeBase::new(1, 1000), 250, 0.3, 48000),
            2400
        );
        assert_eq!(
            samples_before_seek(TimeBase::new(1, 48000), 12000, 0.3, 48000),
            2400
        );
        assert_eq!(
            samples_before_seek(TimeBase::new(1, 1000), 400, 0.3, 48000),
            0
        );
    }
}

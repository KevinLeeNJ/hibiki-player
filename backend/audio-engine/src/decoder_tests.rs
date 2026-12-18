use super::*;
use std::{
    collections::VecDeque,
    io::{self, Cursor},
};
use symphonia::core::{
    audio::{AudioBuffer, Channels, Signal},
    codecs::{CodecParameters, CODEC_TYPE_PCM_F32LE},
    formats::{Cue, Packet, SeekedTo},
    meta::{Metadata, MetadataLog},
};

struct FakeFormat {
    tracks: Vec<Track>,
    packets: VecDeque<Result<Packet, Error>>,
    metadata: MetadataLog,
    on_reset_tracks: Option<Vec<Track>>,
}

impl FakeFormat {
    fn new(tracks: Vec<Track>, packets: Vec<Result<Packet, Error>>) -> Self {
        Self {
            tracks,
            packets: packets.into(),
            metadata: MetadataLog::default(),
            on_reset_tracks: None,
        }
    }
}

impl FormatReader for FakeFormat {
    fn try_new(_source: MediaSourceStream, _options: &FormatOptions) -> Result<Self, Error> {
        unreachable!()
    }

    fn cues(&self) -> &[Cue] {
        &[]
    }

    fn metadata(&mut self) -> Metadata<'_> {
        self.metadata.metadata()
    }

    fn seek(&mut self, _mode: SeekMode, _to: SeekTo) -> Result<SeekedTo, Error> {
        Ok(SeekedTo {
            track_id: 0,
            required_ts: 0,
            actual_ts: 0,
        })
    }

    fn tracks(&self) -> &[Track] {
        &self.tracks
    }

    fn next_packet(&mut self) -> Result<Packet, Error> {
        match self.packets.pop_front() {
            Some(Err(Error::ResetRequired)) => {
                if let Some(next_tracks) = self.on_reset_tracks.take() {
                    self.tracks = next_tracks;
                }
                Err(Error::ResetRequired)
            }
            Some(result) => result,
            None => Err(Error::IoError(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "eof",
            ))),
        }
    }

    fn into_inner(self: Box<Self>) -> MediaSourceStream {
        unreachable!()
    }
}

enum DecodeStep {
    Frames(SignalSpec, Vec<f32>),
    DecodeError(&'static str),
    IoError(io::ErrorKind),
    ResetRequired,
}

struct FakeDecoder {
    params: CodecParameters,
    steps: VecDeque<DecodeStep>,
    buf: AudioBuffer<f32>,
    reset_count: usize,
}

impl FakeDecoder {
    fn new(rate: u32, steps: Vec<DecodeStep>) -> Self {
        let mut params = CodecParameters::new();
        params
            .for_codec(CODEC_TYPE_PCM_F32LE)
            .with_sample_rate(rate);
        let spec = SignalSpec::new(rate, Channels::FRONT_LEFT | Channels::FRONT_RIGHT);
        Self {
            params,
            steps: steps.into(),
            buf: AudioBuffer::new(16, spec),
            reset_count: 0,
        }
    }
}

impl Decoder for FakeDecoder {
    fn try_new(_params: &CodecParameters, _options: &DecoderOptions) -> Result<Self, Error> {
        unreachable!()
    }

    fn supported_codecs() -> &'static [symphonia::core::codecs::CodecDescriptor] {
        &[]
    }

    fn reset(&mut self) {
        self.reset_count += 1;
    }

    fn codec_params(&self) -> &CodecParameters {
        &self.params
    }

    fn decode(&mut self, _packet: &Packet) -> Result<AudioBufferRef<'_>, Error> {
        match self.steps.pop_front().expect("scheduled decode step") {
            DecodeStep::Frames(spec, interleaved) => {
                let channels = spec.channels.count();
                let frames = interleaved.len() / channels;
                self.buf = AudioBuffer::new(frames as u64, spec);
                self.buf.render_reserved(Some(frames));
                for (frame_idx, chunk) in interleaved.chunks_exact(channels).enumerate() {
                    for (ch, &sample) in chunk.iter().enumerate() {
                        self.buf.chan_mut(ch)[frame_idx] = sample;
                    }
                }
                Ok(AudioBufferRef::F32(std::borrow::Cow::Borrowed(&self.buf)))
            }
            DecodeStep::DecodeError(message) => Err(Error::DecodeError(message)),
            DecodeStep::IoError(kind) => Err(Error::IoError(io::Error::new(kind, "short packet"))),
            DecodeStep::ResetRequired => Err(Error::ResetRequired),
        }
    }

    fn finalize(&mut self) -> symphonia::core::codecs::FinalizeResult {
        Default::default()
    }

    fn last_decoded(&self) -> AudioBufferRef<'_> {
        AudioBufferRef::F32(std::borrow::Cow::Borrowed(&self.buf))
    }
}

fn stereo_spec(rate: u32) -> SignalSpec {
    SignalSpec::new(rate, Channels::FRONT_LEFT | Channels::FRONT_RIGHT)
}

fn mono_spec(rate: u32) -> SignalSpec {
    SignalSpec::new(rate, Channels::FRONT_LEFT)
}

fn dummy_packet(track_id: u32, ts: u64) -> Packet {
    Packet::new_from_slice(track_id, ts, 4, &[0; 4])
}

fn pcm_track(id: u32, rate: u32, channels: Channels) -> Track {
    let mut params = CodecParameters::new();
    params
        .for_codec(CODEC_TYPE_PCM_F32LE)
        .with_sample_rate(rate)
        .with_channels(channels)
        .with_max_frames_per_packet(16);
    Track::new(id, params)
}

fn stream_from_fakes(format: FakeFormat, decoder: FakeDecoder, rate: u32) -> DecoderStream {
    DecoderStream {
        format: Box::new(format),
        decoder: Box::new(decoder),
        track_id: 0,
        rate,
        duration: 0.0,
        replay_gain: Tags::default(),
        time_base: TimeBase::new(1, rate),
        output: PacketOutput::new(0.0),
        consecutive_decode_errors: 0,
        decoded_any_packet: false,
        last_decode_error: None,
    }
}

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
    let mut decoder =
        DecoderStream::open_with_hint(Box::new(Cursor::new(wav_bytes(4800, 48000))), 0.0, &hint)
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

#[test]
fn skips_corrupt_mp3_packet_and_finishes_cleanly_on_trailing_bad_packets() {
    let format = FakeFormat::new(
        vec![pcm_track(
            0,
            44100,
            Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
        )],
        vec![
            Ok(dummy_packet(0, 0)),
            Ok(dummy_packet(0, 2)),
            Ok(dummy_packet(0, 4)),
            Ok(dummy_packet(0, 6)),
            Ok(dummy_packet(0, 8)),
        ],
    );
    let decoder = FakeDecoder::new(
        44100,
        vec![
            DecodeStep::Frames(stereo_spec(44100), vec![0.25, -0.25]),
            DecodeStep::DecodeError("mpa: invalid audio buffer signal spec for packet"),
            DecodeStep::Frames(stereo_spec(44100), vec![0.5, -0.5]),
            DecodeStep::DecodeError("mpa: invalid audio buffer signal spec for packet"),
            DecodeStep::IoError(io::ErrorKind::UnexpectedEof),
        ],
    );
    let mut stream = stream_from_fakes(format, decoder, 44100);
    assert_eq!(stream.next().unwrap(), Some(&[[0.25, -0.25]][..]));
    assert_eq!(stream.next().unwrap(), Some(&[[0.5, -0.5]][..]));
    assert_eq!(stream.next().unwrap(), None);
}

#[test]
fn fails_when_consecutive_decode_errors_reach_limit() {
    let packets = (0..MAX_CONSECUTIVE_DECODE_ERRORS)
        .map(|i| Ok(dummy_packet(0, i as u64)))
        .collect();
    let steps = (0..MAX_CONSECUTIVE_DECODE_ERRORS)
        .map(|_| DecodeStep::DecodeError("mpa: corrupt frame"))
        .collect();
    let mut stream = stream_from_fakes(
        FakeFormat::new(vec![pcm_track(0, 44100, Channels::FRONT_LEFT)], packets),
        FakeDecoder::new(44100, steps),
        44100,
    );
    let error = stream.next().unwrap_err();
    assert!(error.0.contains("mpa: corrupt frame"), "got: {}", error.0);
}

#[test]
fn fails_if_stream_ends_without_any_valid_decoded_packet() {
    let mut stream = stream_from_fakes(
        FakeFormat::new(
            vec![pcm_track(0, 44100, Channels::FRONT_LEFT)],
            vec![Ok(dummy_packet(0, 0)), Ok(dummy_packet(0, 1))],
        ),
        FakeDecoder::new(
            44100,
            vec![
                DecodeStep::DecodeError("mpa: invalid audio buffer signal spec for packet"),
                DecodeStep::ResetRequired,
            ],
        ),
        44100,
    );
    assert!(stream.next().is_err());
}

#[test]
fn reallocates_sample_buffer_when_channel_layout_changes_midstream() {
    let mut stream = stream_from_fakes(
        FakeFormat::new(
            vec![pcm_track(0, 48000, Channels::FRONT_LEFT)],
            vec![Ok(dummy_packet(0, 0)), Ok(dummy_packet(0, 2))],
        ),
        FakeDecoder::new(
            48000,
            vec![
                DecodeStep::Frames(mono_spec(48000), vec![0.1, 0.2]),
                DecodeStep::Frames(stereo_spec(48000), vec![0.3, -0.3, 0.4, -0.4]),
            ],
        ),
        48000,
    );
    assert_eq!(stream.next().unwrap(), Some(&[[0.1, 0.1], [0.2, 0.2]][..]));
    assert_eq!(
        stream.next().unwrap(),
        Some(&[[0.3, -0.3], [0.4, -0.4]][..])
    );
}

#[test]
fn select_track_skips_null_codec_default_track() {
    let null_track = Track::new(0, CodecParameters::new());
    let audio_track = pcm_track(7, 44100, Channels::FRONT_LEFT | Channels::FRONT_RIGHT);
    let format = FakeFormat::new(vec![null_track, audio_track], vec![]);
    let selected = select_track(&format).unwrap();
    assert_eq!(selected.id, 7);
}

#[test]
fn handles_format_reset_required_for_chained_streams_and_rejects_rate_change() {
    let mut same_rate_format = FakeFormat::new(
        vec![pcm_track(
            0,
            44100,
            Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
        )],
        vec![
            Err(Error::ResetRequired),
            Ok(Packet::new_from_slice(
                1,
                0,
                1,
                &[0.25_f32.to_le_bytes(), (-0.25_f32).to_le_bytes()].concat(),
            )),
        ],
    );
    same_rate_format.on_reset_tracks = Some(vec![pcm_track(
        1,
        44100,
        Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
    )]);
    let mut stream = stream_from_fakes(same_rate_format, FakeDecoder::new(44100, vec![]), 44100);
    assert_eq!(stream.next().unwrap(), Some(&[[0.25, -0.25]][..]));

    let mut diff_rate_format = FakeFormat::new(
        vec![pcm_track(
            0,
            44100,
            Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
        )],
        vec![Err(Error::ResetRequired)],
    );
    diff_rate_format.on_reset_tracks = Some(vec![pcm_track(
        1,
        48000,
        Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
    )]);
    let mut diff_stream =
        stream_from_fakes(diff_rate_format, FakeDecoder::new(44100, vec![]), 44100);
    let err = diff_stream.next().unwrap_err();
    assert!(err
        .0
        .contains("Midstream sample rate changes are unsupported"));
}

fn mp3_frame(mono: bool) -> Vec<u8> {
    // MPEG-1 Layer 3, 128 kbps, 44.1 kHz, no CRC, no padding -> 417 bytes.
    let mut frame = vec![0u8; 417];
    frame[0] = 0xFF;
    frame[1] = 0xFB;
    frame[2] = 0x90;
    frame[3] = if mono { 0xC0 } else { 0x00 };
    frame
}

#[test]
fn decodes_mp3_midstream_stereo_to_mono_channel_switch_without_silence() {
    let mut bytes = Vec::new();
    bytes.extend(mp3_frame(false));
    bytes.extend(mp3_frame(false));
    bytes.extend(mp3_frame(true));
    bytes.extend(mp3_frame(true));
    bytes.extend(mp3_frame(false));

    let mut hint = Hint::new();
    hint.with_extension("mp3");
    let mut stream = DecoderStream::open_with_hint(Box::new(Cursor::new(bytes)), 0.0, &hint)
        .expect("open synthetic mp3");
    let mut total_frames = 0usize;
    while let Some(frames) = stream.next().expect("decode frame across channel switch") {
        total_frames += frames.len();
    }
    // 5 MP3 frames * 1152 samples/frame = 5760 frames; none should be dropped across stereo<->mono.
    assert_eq!(total_frames, 5 * 1152);
}

use super::NetworkMedia;
use crate::model::AudioError;
use std::{
    env,
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::Duration,
};
use symphonia::core::io::MediaSource;
use tempfile::TempDir;
use tokio_util::sync::CancellationToken;

const ASF_HEADER: [u8; 16] = [
    0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c,
];
const MAX_PCM_CACHE_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Format {
    Asf,
    Dsf,
    Dff,
    Ape,
    WavPack,
    Tta,
    Musepack7,
    Musepack8,
    OggOpus,
}

impl Format {
    pub fn detect(header: &[u8; 36]) -> Option<Self> {
        if header.starts_with(b"DSD ") {
            Some(Self::Dsf)
        } else if header.starts_with(b"FRM8") && &header[12..16] == b"DSD " {
            Some(Self::Dff)
        } else if header.starts_with(b"MAC ") {
            Some(Self::Ape)
        } else if header.starts_with(b"wvpk") {
            Some(Self::WavPack)
        } else if header.starts_with(b"TTA1") {
            Some(Self::Tta)
        } else if header.starts_with(b"MP+") {
            Some(Self::Musepack7)
        } else if header.starts_with(b"MPCK") {
            Some(Self::Musepack8)
        } else if header.starts_with(&ASF_HEADER) {
            Some(Self::Asf)
        } else if header.starts_with(b"OggS") && header[26] == 1 && &header[28..36] == b"OpusHead" {
            Some(Self::OggOpus)
        } else {
            None
        }
    }

    pub fn convert(
        self,
        mut media: NetworkMedia,
        cancel: &CancellationToken,
    ) -> Result<ConvertedMedia, AudioError> {
        let directory = tempfile::tempdir().map_err(io_error)?;
        let output = directory.path().join("decoded.flac");
        if self.requires_seekable() {
            let input = directory.path().join("input");
            spool_to_file(&mut media, &input, cancel)?;
            let mut child = self.spawn(&output, Some(&input))?;
            wait_and_cleanup(&mut child, &output, cancel)?;
            return open_converted(directory, output);
        }
        self.convert_piped(directory, &output, media, cancel)
    }

    fn convert_piped(
        self,
        directory: TempDir,
        output: &Path,
        mut media: NetworkMedia,
        cancel: &CancellationToken,
    ) -> Result<ConvertedMedia, AudioError> {
        let mut child = self.spawn(output, None)?;
        let mut stdin = child.stdin.take().expect("piped FFmpeg input");
        let stop_reading = media.cancellation_token();
        let feeder = thread::Builder::new()
            .name("audio-converter-input".into())
            .spawn(move || io::copy(&mut media, &mut stdin));
        let result = if feeder.is_ok() {
            wait_and_cleanup(&mut child, output, cancel)
        } else {
            Err(AudioError("Unable to start audio converter input".into()))
        };
        stop_reading.cancel();
        let input_result = feeder.ok().map(|feeder| feeder.join());
        result?;
        match input_result {
            Some(Ok(Ok(_))) => {}
            Some(Ok(Err(error))) if error.kind() == io::ErrorKind::BrokenPipe => {}
            Some(Ok(Err(error))) => return Err(io_error(error)),
            _ => return Err(AudioError("Audio converter input thread failed".into())),
        }
        open_converted(directory, output.to_path_buf())
    }

    fn requires_seekable(self) -> bool {
        matches!(
            self,
            Self::Ape | Self::WavPack | Self::Dff | Self::Tta | Self::Musepack7 | Self::Musepack8
        )
    }

    fn demuxer(self) -> &'static str {
        match self {
            Self::Asf => "asf",
            Self::Dsf => "dsf",
            Self::Dff => "dsdiff",
            Self::Ape => "ape",
            Self::WavPack => "wv",
            Self::Tta => "tta",
            Self::Musepack7 => "mpc",
            Self::Musepack8 => "mpc8",
            Self::OggOpus => "ogg",
        }
    }

    fn spawn(self, output: &Path, input: Option<&Path>) -> Result<Child, AudioError> {
        let mut command = Command::new(ffmpeg_path()?);
        command.args(["-nostdin", "-hide_banner", "-loglevel", "error", "-xerror"]);
        match input {
            Some(path) => {
                command.args(["-protocol_whitelist", "file", "-f", self.demuxer()]);
                command.arg("-i").arg(path);
            }
            None => {
                command.args([
                    "-protocol_whitelist",
                    "pipe",
                    "-f",
                    self.demuxer(),
                    "-i",
                    "pipe:0",
                ]);
            }
        }
        command.args([
            "-map",
            "0:a:0",
            "-ac",
            "2",
            "-c:a",
            "flac",
            "-sample_fmt",
            "s32",
            "-bits_per_raw_sample",
            "24",
        ]);
        if matches!(self, Self::Dsf | Self::Dff) {
            command.args(["-ar", "88200"]);
        }
        #[cfg(target_os = "windows")]
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
        command
            .arg(output)
            .stdin(if input.is_some() {
                Stdio::null()
            } else {
                Stdio::piped()
            })
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(io_error)
    }
}

fn spool_to_file(
    media: &mut NetworkMedia,
    path: &Path,
    cancel: &CancellationToken,
) -> Result<(), AudioError> {
    let mut file = File::create(path).map_err(io_error)?;
    let mut buffer = vec![0u8; 64 * 1024];
    let mut written = 0u64;
    loop {
        if cancel.is_cancelled() {
            return Err(AudioError("Cancelled".into()));
        }
        let count = media.read(&mut buffer).map_err(io_error)?;
        if count == 0 {
            break;
        }
        written = written.saturating_add(count as u64);
        if written > MAX_PCM_CACHE_BYTES {
            return Err(AudioError(
                "Audio conversion input exceeds the 512 MiB cache budget".into(),
            ));
        }
        file.write_all(&buffer[..count]).map_err(io_error)?;
    }
    file.flush().map_err(io_error)
}

fn wait_and_cleanup(
    child: &mut Child,
    output: &Path,
    cancel: &CancellationToken,
) -> Result<(), AudioError> {
    let result = wait_for_conversion(child, output, cancel);
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}

fn open_converted(directory: TempDir, output: PathBuf) -> Result<ConvertedMedia, AudioError> {
    let file = File::open(output).map_err(io_error)?;
    let length = file.metadata().map_err(io_error)?.len();
    Ok(ConvertedMedia {
        file,
        length,
        _directory: directory,
    })
}

fn wait_for_conversion(
    child: &mut Child,
    output: &Path,
    cancel: &CancellationToken,
) -> Result<(), AudioError> {
    loop {
        if cancel.is_cancelled() {
            return Err(AudioError("Cancelled".into()));
        }
        if output
            .metadata()
            .is_ok_and(|metadata| metadata.len() > MAX_PCM_CACHE_BYTES)
        {
            return Err(AudioError(
                "Decoded audio exceeds the 512 MiB cache budget".into(),
            ));
        }
        if let Some(status) = child.try_wait().map_err(io_error)? {
            return if status.success() {
                Ok(())
            } else {
                Err(AudioError(
                    "Local FFmpeg could not decode the audio stream".into(),
                ))
            };
        }
        thread::sleep(Duration::from_millis(20));
    }
}

fn ffmpeg_path() -> Result<PathBuf, AudioError> {
    let binary = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    if let Some(path) = env::var_os("FEISHIN_FFMPEG").map(PathBuf::from) {
        if path.is_absolute() && path.is_file() {
            return Ok(path);
        }
        return Err(AudioError(
            "FEISHIN_FFMPEG must point to an existing absolute executable path".into(),
        ));
    }
    let adjacent = env::current_exe().map_err(io_error)?.with_file_name(binary);
    if adjacent.is_file() {
        return Ok(adjacent);
    }
    env::var_os("PATH")
        .and_then(|path| {
            env::split_paths(&path)
                .filter(|directory| directory.is_absolute())
                .map(|directory| directory.join(binary))
                .find(|candidate| candidate.is_file())
        })
        .ok_or_else(|| {
            AudioError(
                "Install FFmpeg or set FEISHIN_FFMPEG to play Opus, WMA, DSF/DFF, APE, WavPack, TTA and Musepack"
                    .into(),
            )
        })
}

fn io_error(error: io::Error) -> AudioError {
    AudioError(format!("Local audio conversion failed: {error}"))
}

pub(super) struct ConvertedMedia {
    file: File,
    length: u64,
    _directory: TempDir,
}

impl Read for ConvertedMedia {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.file.read(buffer)
    }
}

impl Seek for ConvertedMedia {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        self.file.seek(position)
    }
}

impl MediaSource for ConvertedMedia {
    fn byte_len(&self) -> Option<u64> {
        Some(self.length)
    }

    fn is_seekable(&self) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(prefix: &[u8]) -> [u8; 36] {
        let mut header = [0; 36];
        header[..prefix.len()].copy_from_slice(prefix);
        header
    }

    #[test]
    fn recognizes_compatibility_formats_and_leaves_vorbis_and_flac_native() {
        assert_eq!(Format::detect(&header(b"DSD ")), Some(Format::Dsf));
        assert_eq!(Format::detect(&header(&ASF_HEADER)), Some(Format::Asf));
        assert_eq!(Format::detect(&header(b"fLaC")), None);
        let mut ogg = header(b"OggS");
        ogg[26] = 1;
        ogg[28..].copy_from_slice(b"OpusHead");
        assert_eq!(Format::detect(&ogg), Some(Format::OggOpus));
        ogg[28..].copy_from_slice(b"\x01vorbis\0");
        assert_eq!(Format::detect(&ogg), None);
    }

    #[test]
    fn detects_ffmpeg_only_containers() {
        let mut dff = header(b"FRM8");
        dff[12..16].copy_from_slice(b"DSD ");
        assert_eq!(Format::detect(&dff), Some(Format::Dff));

        let mut not_dff = header(b"FRM8");
        not_dff[12..16].copy_from_slice(b"DSD2");
        assert_eq!(Format::detect(&not_dff), None);

        assert_eq!(Format::detect(&header(b"MAC ")), Some(Format::Ape));
        assert_eq!(Format::detect(&header(b"wvpk")), Some(Format::WavPack));
        assert_eq!(Format::detect(&header(b"TTA1")), Some(Format::Tta));
        assert_eq!(Format::detect(&header(b"MP+")), Some(Format::Musepack7));
        assert_eq!(Format::detect(&header(b"MPCK")), Some(Format::Musepack8));
    }

    #[test]
    fn selects_demuxers_and_seek_requirements() {
        let expected = [
            (Format::Asf, "asf", false),
            (Format::Dsf, "dsf", false),
            (Format::Dff, "dsdiff", true),
            (Format::Ape, "ape", true),
            (Format::WavPack, "wv", true),
            (Format::Tta, "tta", true),
            (Format::Musepack7, "mpc", true),
            (Format::Musepack8, "mpc8", true),
            (Format::OggOpus, "ogg", false),
        ];
        for (format, demuxer, seekable) in expected {
            assert_eq!(format.demuxer(), demuxer);
            assert_eq!(format.requires_seekable(), seekable);
        }
    }
}

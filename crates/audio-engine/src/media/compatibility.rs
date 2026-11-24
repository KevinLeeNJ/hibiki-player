use super::NetworkMedia;
use crate::model::AudioError;
use std::{
    env,
    fs::File,
    io::{self, Read, Seek, SeekFrom},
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
    OggOpus,
}

impl Format {
    pub fn detect(header: &[u8; 36]) -> Option<Self> {
        if header.starts_with(b"DSD ") {
            Some(Self::Dsf)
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
        let mut child = self.spawn(&output)?;
        let mut stdin = child.stdin.take().expect("piped FFmpeg input");
        let stop_reading = media.reader.cancellation_token();
        let feeder = thread::Builder::new()
            .name("audio-converter-input".into())
            .spawn(move || io::copy(&mut media, &mut stdin));
        let result = if feeder.is_ok() {
            wait_for_conversion(&mut child, &output, cancel)
        } else {
            Err(AudioError("Unable to start audio converter input".into()))
        };
        if result.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        stop_reading.cancel();
        let input_result = feeder.ok().map(|feeder| feeder.join());
        result?;
        match input_result {
            Some(Ok(Ok(_))) => {}
            Some(Ok(Err(error))) if error.kind() == io::ErrorKind::BrokenPipe => {}
            Some(Ok(Err(error))) => return Err(io_error(error)),
            _ => return Err(AudioError("Audio converter input thread failed".into())),
        }
        let file = File::open(output).map_err(io_error)?;
        let length = file.metadata().map_err(io_error)?.len();
        Ok(ConvertedMedia {
            file,
            length,
            _directory: directory,
        })
    }

    fn spawn(self, output: &Path) -> Result<Child, AudioError> {
        let demuxer = match self {
            Self::Asf => "asf",
            Self::Dsf => "dsf",
            Self::OggOpus => "ogg",
        };
        let mut command = Command::new(ffmpeg_path()?);
        command.args([
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "pipe",
            "-f",
            demuxer,
            "-i",
            "pipe:0",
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
        if self == Self::Dsf {
            command.args(["-ar", "88200"]);
        }
        #[cfg(target_os = "windows")]
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
        command
            .arg(output)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(io_error)
    }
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
            AudioError("Install FFmpeg or set FEISHIN_FFMPEG to play Opus, WMA and DSF".into())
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

    #[test]
    fn recognizes_compatibility_formats_and_leaves_vorbis_and_flac_native() {
        let header = |prefix: &[u8]| {
            let mut header = [0; 36];
            header[..prefix.len()].copy_from_slice(prefix);
            header
        };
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
}

use super::{RangeMedia, RangeStorage, SharedSync};
use std::{
    io::{self, Read, Seek, SeekFrom},
    sync::Arc,
    time::Duration,
};
use symphonia::core::io::MediaSource;
use tokio_util::sync::CancellationToken;

// A passive cursor. Unlike the playback cursor it cannot request a range, move
// the downloader or abort the primary stream when the analysis is dropped.
struct Reader {
    storage: Arc<RangeStorage>,
    shared: Arc<SharedSync>,
    cancel: CancellationToken,
    length: u64,
    pos: u64,
}

impl RangeMedia {
    pub(in crate::media) fn preview_reader(&self) -> Box<dyn MediaSource> {
        Box::new(Reader {
            storage: self.storage.clone(),
            shared: self.shared.clone(),
            cancel: self.cancel.clone(),
            length: self.content_length,
            pos: 0,
        })
    }
}

impl Read for Reader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() || self.pos >= self.length {
            return Ok(0);
        }
        let available = {
            let mut state = self
                .shared
                .state
                .lock()
                .map_err(|_| io::Error::other("Buffer poisoned"))?;
            loop {
                if state.cancelled || self.cancel.is_cancelled() || state.failed.is_some() {
                    return Err(io::Error::other("Preview source unavailable"));
                }
                let ready = state.ranges.available_from(self.pos);
                if ready > 0 {
                    break ready;
                }
                let (next, _) = self
                    .shared
                    .cvar
                    .wait_timeout(state, Duration::from_millis(100))
                    .map_err(|_| io::Error::other("Buffer poisoned"))?;
                state = next;
            }
        };
        let count = buf.len().min(available as usize);
        let read = self.storage.read_at(self.pos, &mut buf[..count])?;
        self.pos += read as u64;
        Ok(read)
    }
}

impl Seek for Reader {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        let pos = match position {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::Current(n) => self.pos.checked_add_signed(n),
            SeekFrom::End(n) => self.length.checked_add_signed(n),
        };
        self.pos = pos.ok_or_else(|| io::Error::other("Invalid preview offset"))?;
        Ok(self.pos)
    }
}

impl MediaSource for Reader {
    fn is_seekable(&self) -> bool {
        true
    }
    fn byte_len(&self) -> Option<u64> {
        Some(self.length)
    }
}

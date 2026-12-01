#[cfg(unix)]
use std::os::unix::fs::FileExt;
#[cfg(windows)]
use std::os::windows::fs::FileExt;
use std::{
    fs::File,
    io,
    sync::{Arc, Mutex},
};

/// Sorted, non-overlapping, coalesced byte intervals `[start, end)` already
/// written into storage.
#[derive(Default)]
pub(super) struct DownloadedRanges {
    intervals: Vec<(u64, u64)>,
}

impl DownloadedRanges {
    pub fn insert(&mut self, start: u64, end: u64) {
        if start >= end {
            return;
        }
        let mut merged_start = start;
        let mut merged_end = end;
        let mut idx = self
            .intervals
            .partition_point(|&(_, item_end)| item_end < start);
        let remove_from = idx;
        while idx < self.intervals.len() && self.intervals[idx].0 <= merged_end {
            merged_start = merged_start.min(self.intervals[idx].0);
            merged_end = merged_end.max(self.intervals[idx].1);
            idx += 1;
        }
        self.intervals.splice(
            remove_from..idx,
            std::iter::once((merged_start, merged_end)),
        );
    }

    pub fn available_from(&self, pos: u64) -> u64 {
        let idx = self.intervals.partition_point(|&(start, _)| start <= pos);
        if idx == 0 {
            return 0;
        }
        let (_, end) = self.intervals[idx - 1];
        end.saturating_sub(pos)
    }

    pub fn is_complete(&self, total_len: u64) -> bool {
        if total_len == 0 {
            return true;
        }
        self.intervals.as_slice() == [(0, total_len)]
    }

    /// Returns the first missing byte offset starting at or after `from`,
    /// wrapping around to `0..from` once `from..total_len` is completely filled.
    pub fn next_gap(&self, from: u64, total_len: u64) -> Option<u64> {
        let clamped = from.min(total_len);
        if let Some(gap) = self.first_gap_in(clamped, total_len) {
            return Some(gap);
        }
        if clamped > 0 {
            return self.first_gap_in(0, clamped);
        }
        None
    }

    fn first_gap_in(&self, start: u64, end: u64) -> Option<u64> {
        let mut cursor = start;
        let mut idx = self
            .intervals
            .partition_point(|&(_, item_end)| item_end <= start);
        while idx < self.intervals.len() && cursor < end {
            let (item_start, item_end) = self.intervals[idx];
            if item_start > cursor {
                return Some(cursor);
            }
            if item_end > cursor {
                cursor = item_end.min(end);
            }
            idx += 1;
        }
        (cursor < end).then_some(cursor)
    }
}

pub(super) enum RangeStorage {
    Memory(Mutex<Vec<u8>>),
    TempFile(Arc<File>),
}

impl RangeStorage {
    pub fn new(total_len: u64, memory_limit_bytes: usize) -> io::Result<Arc<Self>> {
        if total_len <= memory_limit_bytes as u64 {
            let len = usize::try_from(total_len)
                .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Buffer too large"))?;
            Ok(Arc::new(Self::Memory(Mutex::new(vec![0u8; len]))))
        } else {
            Self::new_temp_file()
        }
    }

    pub fn new_temp_file() -> io::Result<Arc<Self>> {
        Ok(Arc::new(Self::TempFile(Arc::new(tempfile::tempfile()?))))
    }

    pub fn read_at(&self, offset: u64, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Memory(mem) => {
                let guard = mem
                    .lock()
                    .map_err(|_| io::Error::other("Memory buffer poisoned"))?;
                let start = usize::try_from(offset).unwrap_or(guard.len());
                if start >= guard.len() {
                    return Ok(0);
                }
                let available = (guard.len() - start).min(buf.len());
                buf[..available].copy_from_slice(&guard[start..start + available]);
                Ok(available)
            }
            Self::TempFile(file) => {
                #[cfg(windows)]
                {
                    file.seek_read(buf, offset)
                }
                #[cfg(unix)]
                {
                    file.read_at(buf, offset)
                }
            }
        }
    }

    pub fn write_at(&self, offset: u64, data: &[u8]) -> io::Result<()> {
        match self {
            Self::Memory(mem) => {
                let mut guard = mem
                    .lock()
                    .map_err(|_| io::Error::other("Memory buffer poisoned"))?;
                let start = usize::try_from(offset)
                    .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Offset overflow"))?;
                let end = start
                    .checked_add(data.len())
                    .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Write overflow"))?;
                if end > guard.len() {
                    guard.resize(end, 0);
                }
                guard[start..end].copy_from_slice(data);
                Ok(())
            }
            Self::TempFile(file) => {
                let mut written = 0usize;
                while written < data.len() {
                    let pos = offset + written as u64;
                    #[cfg(windows)]
                    let n = file.seek_write(&data[written..], pos)?;
                    #[cfg(unix)]
                    let n = file.write_at(&data[written..], pos)?;
                    if n == 0 {
                        return Err(io::Error::new(
                            io::ErrorKind::WriteZero,
                            "Failed to write chunk to temp storage",
                        ));
                    }
                    written += n;
                }
                Ok(())
            }
        }
    }
}

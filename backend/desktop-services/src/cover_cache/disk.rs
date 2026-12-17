use super::CachedCoverEntry;
use crate::error::{ServiceError, ServiceResult};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const CACHE_FILE_MAGIC: &[u8; 4] = b"HBC1";

pub fn decode_cache_record(raw: &[u8]) -> Option<CachedCoverEntry> {
    if raw.len() < 5 || &raw[0..4] != CACHE_FILE_MAGIC {
        return None;
    }
    let mime_len = raw[4] as usize;
    let payload_offset = 5 + mime_len;
    if mime_len == 0 || payload_offset > raw.len() {
        return None;
    }
    let content_type = std::str::from_utf8(&raw[5..payload_offset]).ok()?;
    if !content_type.starts_with("image/") {
        return None;
    }
    Some(CachedCoverEntry {
        bytes: raw[payload_offset..].to_vec(),
        content_type: content_type.to_string(),
    })
}

pub fn encode_cache_record(entry: &CachedCoverEntry) -> ServiceResult<Vec<u8>> {
    let mime = entry.content_type.as_bytes();
    if mime.is_empty() || mime.len() > 255 {
        return Err(ServiceError::InvalidRequest(
            "Invalid image content-type length".into(),
        ));
    }
    let mut out = Vec::with_capacity(5 + mime.len() + entry.bytes.len());
    out.extend_from_slice(CACHE_FILE_MAGIC);
    out.push(mime.len() as u8);
    out.extend_from_slice(mime);
    out.extend_from_slice(&entry.bytes);
    Ok(out)
}

pub fn normalize_image_content_type(raw_header: &str) -> Option<String> {
    let media_type = raw_header.split(';').next()?.trim().to_ascii_lowercase();
    media_type.starts_with("image/").then_some(media_type)
}

pub fn sniff_image_content_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[0..3] == [0xff, 0xd8, 0xff] {
        return Some("image/jpeg");
    }
    if bytes.len() >= 8 && bytes[0..8] == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] {
        return Some("image/png");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 6 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"avif" || brand == b"avis" {
            return Some("image/avif");
        }
        if brand == b"heic" || brand == b"heix" || brand == b"mif1" {
            return Some("image/heic");
        }
    }
    if bytes.len() >= 2 && &bytes[0..2] == b"BM" {
        return Some("image/bmp");
    }
    None
}

pub(super) async fn prune_disk_dir(dir: &Path, max_disk_bytes: usize) -> std::io::Result<()> {
    let mut rd = tokio::fs::read_dir(dir).await?;
    let mut files: Vec<(PathBuf, u128, usize)> = Vec::new();
    let mut total_size = 0usize;
    while let Some(entry) = rd.next_entry().await? {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("cache") {
            continue;
        }
        let Ok(meta) = entry.metadata().await else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let size = meta.len() as usize;
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos());
        total_size += size;
        files.push((path, mtime, size));
    }
    if total_size <= max_disk_bytes {
        return Ok(());
    }
    let target = (max_disk_bytes * 9) / 10;
    files.sort_by_key(|(_, mtime, _)| *mtime);
    for (path, _, size) in files {
        if total_size <= target {
            break;
        }
        let _ = tokio::fs::remove_file(path).await;
        total_size = total_size.saturating_sub(size);
    }
    Ok(())
}

pub(super) fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub(super) fn now_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
}

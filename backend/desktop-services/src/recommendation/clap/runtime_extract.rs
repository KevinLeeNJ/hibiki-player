use crate::error::{ServiceError, ServiceResult};
use flate2::read::GzDecoder;
use std::fs::File;
use std::io;
use std::path::Path;

/// Extracts the single ONNX Runtime shared library (`libonnxruntime*.dylib`, `onnxruntime.dll`,
/// or `libonnxruntime*.so*`) from a downloaded Microsoft ORT `.tgz` or `.zip` archive into
/// `dest_path` atomically.
pub(crate) fn extract_ort_shared_library(
    archive_path: &Path,
    dest_path: &Path,
) -> ServiceResult<u64> {
    let tmp_dest = dest_path.with_extension("dylib.extracting");
    let result = if is_zip_path(archive_path) {
        extract_from_zip(archive_path, &tmp_dest)
    } else {
        extract_from_tgz(archive_path, &tmp_dest)
    };
    match result {
        Ok(bytes) => {
            std::fs::rename(&tmp_dest, dest_path)?;
            Ok(bytes)
        }
        Err(err) => {
            let _ = std::fs::remove_file(&tmp_dest);
            Err(err)
        }
    }
}

fn is_zip_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}

fn is_ort_lib_filename(name: &str) -> bool {
    #[cfg(target_os = "macos")]
    {
        name.starts_with("libonnxruntime") && name.ends_with(".dylib")
    }
    #[cfg(target_os = "windows")]
    {
        name.eq_ignore_ascii_case("onnxruntime.dll")
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        name.starts_with("libonnxruntime.so")
    }
}

fn extract_from_tgz(archive_path: &Path, tmp_dest: &Path) -> ServiceResult<u64> {
    let file = File::open(archive_path)?;
    let gz = GzDecoder::new(file);
    let mut archive = tar::Archive::new(gz);
    for entry in archive.entries()? {
        let mut entry = entry?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let path = entry.path()?;
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if is_ort_lib_filename(name) {
            let mut out = File::create(tmp_dest)?;
            let bytes = io::copy(&mut entry, &mut out)?;
            if bytes > 0 {
                return Ok(bytes);
            }
        }
    }
    Err(ServiceError::Other(
        "ONNX Runtime shared library not found in .tgz archive".into(),
    ))
}

fn extract_from_zip(archive_path: &Path, tmp_dest: &Path) -> ServiceResult<u64> {
    let file = File::open(archive_path)?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|e| ServiceError::Other(format!("failed to open ORT zip: {e}")))?;
    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|e| ServiceError::Other(format!("failed to read ORT zip entry: {e}")))?;
        if !entry.is_file() {
            continue;
        }
        let Ok(entry_name) = entry.name() else {
            continue;
        };
        let name = Path::new(entry_name.as_ref())
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        if is_ort_lib_filename(name) {
            let mut out = File::create(tmp_dest)?;
            let bytes = io::copy(&mut entry, &mut out)?;
            if bytes > 0 {
                return Ok(bytes);
            }
        }
    }
    Err(ServiceError::Other(
        "ONNX Runtime shared library not found in .zip archive".into(),
    ))
}

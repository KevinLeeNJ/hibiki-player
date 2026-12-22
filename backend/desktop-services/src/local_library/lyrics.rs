use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use lofty::tag::ItemKey;
use std::path::Path;

pub fn read_local_lyrics(audio_path: &Path, embedded_lyrics: Option<&str>) -> Option<String> {
    if let Some(sidecar) = read_sidecar_lrc(audio_path) {
        return Some(sidecar);
    }
    if let Some(text) = embedded_lyrics.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(text.to_string());
    }
    read_embedded_lyrics(audio_path)
}

fn read_sidecar_lrc(audio_path: &Path) -> Option<String> {
    for ext in ["lrc", "LRC"] {
        let candidate = audio_path.with_extension(ext);
        if candidate.is_file() {
            if let Ok(bytes) = std::fs::read(&candidate) {
                let decoded = decode_lrc_bytes(&bytes);
                let cleaned = decoded.strip_prefix('\u{feff}').unwrap_or(&decoded).trim();
                if !cleaned.is_empty() {
                    return Some(cleaned.to_string());
                }
            }
        }
    }
    None
}

/// Decodes `.lrc` bytes supporting UTF-8 (with/without BOM), UTF-16LE/BE BOM,
/// and GBK/GB18030 fallback (matching legacy Windows lyric files).
pub(crate) fn decode_lrc_bytes(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let (cow, _, _) = encoding_rs::UTF_16LE.decode(rest);
        return cow.into_owned();
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let (cow, _, _) = encoding_rs::UTF_16BE.decode(rest);
        return cow.into_owned();
    }
    if let Ok(utf8) = std::str::from_utf8(bytes) {
        return utf8.to_string();
    }
    let (cow, _, _) = encoding_rs::GB18030.decode(bytes);
    cow.into_owned()
}

fn read_embedded_lyrics(audio_path: &Path) -> Option<String> {
    let tagged = Probe::open(audio_path)
        .ok()?
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    for key in [ItemKey::Lyrics, ItemKey::UnsyncLyrics] {
        if let Some(text) = tag.get_string(key).map(str::trim).filter(|s| !s.is_empty()) {
            return Some(text.to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_bom_utf16_and_gb18030_lrc_bytes() {
        let utf8_bom = "\u{feff}[00:01.00]你好世界";
        assert_eq!(decode_lrc_bytes(utf8_bom.as_bytes()), utf8_bom);

        let (gbk_bytes, _, had_errors) = encoding_rs::GB18030.encode("[00:02.00]中文歌词");
        assert!(!had_errors);
        assert_eq!(decode_lrc_bytes(&gbk_bytes), "[00:02.00]中文歌词");

        let mut utf16_le = vec![0xFF, 0xFE];
        for unit in "[00:03.00]夜曲".encode_utf16() {
            utf16_le.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_lrc_bytes(&utf16_le), "[00:03.00]夜曲");
    }
}

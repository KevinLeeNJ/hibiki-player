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
            if let Ok(raw) = std::fs::read_to_string(&candidate) {
                let cleaned = raw.strip_prefix('\u{feff}').unwrap_or(&raw).trim();
                if !cleaned.is_empty() {
                    return Some(cleaned.to_string());
                }
            }
        }
    }
    None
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

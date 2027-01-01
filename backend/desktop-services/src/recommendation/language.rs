use crate::recommendation::genre_data;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DetectedLanguage {
    Zh,
    Yue,
    Ja,
    Ko,
    En,
    Instrumental,
}

impl DetectedLanguage {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Zh => "zh",
            Self::Yue => "yue",
            Self::Ja => "ja",
            Self::Ko => "ko",
            Self::En => "en",
            Self::Instrumental => "instrumental",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        let lower = raw.trim().to_ascii_lowercase();
        if lower.is_empty() {
            return None;
        }
        let rules = genre_data::language_scene_rules();
        for (code, aliases) in &rules.language_parse_aliases {
            if aliases.iter().any(|a| a.to_lowercase() == lower) {
                return match code.as_str() {
                    "zh" => Some(Self::Zh),
                    "yue" => Some(Self::Yue),
                    "ja" => Some(Self::Ja),
                    "ko" => Some(Self::Ko),
                    "en" => Some(Self::En),
                    "instrumental" => Some(Self::Instrumental),
                    _ => None,
                };
            }
        }
        None
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LanguageDetection {
    pub language: DetectedLanguage,
    pub source: &'static str,
}

/// Deterministic language inference from canonical genre IDs when no explicit API language is present.
pub fn language_from_genre(genre_id: &str) -> Option<DetectedLanguage> {
    match genre_id.trim().to_ascii_lowercase().as_str() {
        "mandopop" | "guofeng" => Some(DetectedLanguage::Zh),
        "cantopop" => Some(DetectedLanguage::Yue),
        "j_pop" | "city_pop" => Some(DetectedLanguage::Ja),
        "k_pop" => Some(DetectedLanguage::Ko),
        "instrumental" | "solo_piano" | "acoustic" => Some(DetectedLanguage::Instrumental),
        _ => None,
    }
}

/// Detects language from cached lyrics text (plain LRC or JSON payload) without network I/O.
pub fn detect_lyrics_language(raw: &str) -> Option<DetectedLanguage> {
    let text = extract_lyrics_body(raw);
    let (mut kana, mut hangul, mut cjk, mut latin, mut in_bracket) = (0usize, 0, 0, 0, false);
    for ch in text.chars() {
        match ch {
            '[' => in_bracket = true,
            ']' => in_bracket = false,
            _ if in_bracket => {}
            _ => match ch as u32 {
                0x3040..=0x30FF | 0x31F0..=0x31FF => kana += 1,
                0xAC00..=0xD7AF | 0x1100..=0x11FF => hangul += 1,
                0x4E00..=0x9FFF | 0x3400..=0x4DBF => cjk += 1,
                _ if ch.is_ascii_alphabetic() => latin += 1,
                _ => {}
            },
        }
    }
    let total = kana + hangul + cjk + latin;
    if total < 12 {
        return None;
    }
    let ratio = |n: usize| (n as f32) / (total as f32);
    if kana >= 4 && ratio(kana) >= 0.08 {
        Some(DetectedLanguage::Ja)
    } else if hangul >= 4 && ratio(hangul) >= 0.15 {
        Some(DetectedLanguage::Ko)
    } else if cjk >= 4 && ratio(cjk) >= 0.20 {
        Some(DetectedLanguage::Zh)
    } else if ratio(latin) >= 0.60 {
        Some(DetectedLanguage::En)
    } else {
        None
    }
}

fn extract_lyrics_body(raw: &str) -> String {
    let trimmed = raw.trim();
    if !trimmed.starts_with('{') && !trimmed.starts_with('[') {
        return trimmed.to_string();
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return trimmed.to_string();
    };
    let mut out = String::new();
    collect_lyric_strings(&val, &mut out);
    out
}

fn collect_lyric_strings(v: &serde_json::Value, out: &mut String) {
    match v {
        serde_json::Value::String(s) if s.len() >= 2 => {
            out.push_str(s);
            out.push(' ');
        }
        serde_json::Value::Array(arr) => arr.iter().for_each(|x| collect_lyric_strings(x, out)),
        serde_json::Value::Object(map) => {
            for (k, val) in map {
                if matches!(
                    k.as_str(),
                    "lyrics" | "synced" | "plain" | "text" | "value" | "lrc"
                ) {
                    collect_lyric_strings(val, out);
                }
            }
        }
        _ => {}
    }
}

/// Refines generic `"pop"` using high-confidence API or cached lyrics language.
pub fn refine_pop_with_language(primary_genre: String, lang: Option<LanguageDetection>) -> String {
    if primary_genre != "pop" {
        return primary_genre;
    }
    match lang
        .filter(|l| matches!(l.source, "api" | "lyrics"))
        .map(|l| l.language)
    {
        Some(DetectedLanguage::Ja) => "j_pop".to_string(),
        Some(DetectedLanguage::Ko) => "k_pop".to_string(),
        Some(DetectedLanguage::Zh) => "mandopop".to_string(),
        Some(DetectedLanguage::Yue) => "cantopop".to_string(),
        _ => primary_genre,
    }
}

/// Resolves track language with priority: explicit API language -> cached lyrics -> genre fallback.
pub fn resolve_api_language(
    api_language: Option<&str>,
    cached_lyrics: Option<&str>,
    primary_genre: Option<&str>,
) -> Option<LanguageDetection> {
    if let Some(lang) = api_language.and_then(DetectedLanguage::parse) {
        return Some(LanguageDetection {
            language: lang,
            source: "api",
        });
    }
    if let Some(lang) = cached_lyrics.and_then(detect_lyrics_language) {
        return Some(LanguageDetection {
            language: lang,
            source: "lyrics",
        });
    }
    if let Some(lang) = primary_genre.and_then(language_from_genre) {
        return Some(LanguageDetection {
            language: lang,
            source: "genre",
        });
    }
    None
}

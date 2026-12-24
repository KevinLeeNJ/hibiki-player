use serde::{Deserialize, Serialize};

pub const INSTRUMENTAL_CLAP_THRESHOLD: f32 = 0.72;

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
        match raw.trim().to_ascii_lowercase().as_str() {
            "zh" | "zh-cn" | "zh-tw" | "zh-hans" | "zh-hant" | "cmn" | "mandarin" | "chinese"
            | "mandopop" | "c-pop" | "cpop" | "华语" | "国语" | "普通话" | "中文" => {
                Some(Self::Zh)
            }
            "yue" | "zh-hk" | "cantonese" | "cantopop" | "粤语" | "廣東話" | "广东话" => {
                Some(Self::Yue)
            }
            "ja" | "jp" | "jpn" | "japanese" | "j-pop" | "jpop" | "j-rock" | "jrock" | "日语"
            | "日語" | "日本語" => Some(Self::Ja),
            "ko" | "kr" | "kor" | "korean" | "k-pop" | "kpop" | "韩语" | "韓語" | "한국어" => {
                Some(Self::Ko)
            }
            "en" | "eng" | "english" | "英语" | "英文" | "欧美" => Some(Self::En),
            "instrumental" | "inst" | "pure" | "纯音乐" | "純音樂" | "器乐" | "伴奏" => {
                Some(Self::Instrumental)
            }
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LanguageDetection {
    pub language: DetectedLanguage,
    pub source: &'static str,
}

const CANTONESE_MARKERS: &[char] = &[
    '嘅', '咗', '佢', '係', '唔', '冇', '喺', '咁', '啲', '咩', '睇', '嚟', '嘢', '嗰', '諗', '俾',
    '攞', '搵', '咪', '啱', '瞓', '乜', '㗎', '咯', '嘅', '喎', '囉', '啩', '啫', '啦', '喂',
];

const CANTONESE_PHRASES: &[&str] = &[
    "點解",
    "边度",
    "邊度",
    "知道唔",
    "唔係",
    "冇得",
    "唔好",
    "係咪",
    "有冇",
    "佢哋",
    "我哋",
    "你哋",
    "咁樣",
    "而家",
    "呢個",
    "嗰個",
    "返屋企",
    "鐘意",
    "鍾意",
];

#[derive(Default)]
struct ScriptCounts {
    kana: usize,
    hangul: usize,
    cjk: usize,
    latin: usize,
    cantonese_hits: usize,
}

impl ScriptCounts {
    fn total(&self) -> usize {
        self.kana + self.hangul + self.cjk + self.latin
    }
}

fn strip_lrc_timestamps(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_bracket = false;
    for ch in text.chars() {
        match ch {
            '[' => in_bracket = true,
            ']' => {
                in_bracket = false;
                out.push(' ');
            }
            _ if !in_bracket => out.push(ch),
            _ => {}
        }
    }
    out
}

fn count_scripts(text: &str) -> ScriptCounts {
    let mut counts = ScriptCounts::default();
    for ch in text.chars() {
        let code = ch as u32;
        if (0x3040..=0x30FF).contains(&code) || (0x31F0..=0x31FF).contains(&code) {
            counts.kana += 1;
        } else if (0xAC00..=0xD7AF).contains(&code) || (0x1100..=0x11FF).contains(&code) {
            counts.hangul += 1;
        } else if (0x4E00..=0x9FFF).contains(&code) || (0x3400..=0x4DBF).contains(&code) {
            counts.cjk += 1;
            if CANTONESE_MARKERS.contains(&ch) {
                counts.cantonese_hits += 1;
            }
        } else if ch.is_ascii_alphabetic() {
            counts.latin += 1;
        }
    }
    for phrase in CANTONESE_PHRASES {
        counts.cantonese_hits += text.matches(phrase).count() * 2;
    }
    counts
}

fn detect_from_lyrics(lyrics: &str) -> Option<DetectedLanguage> {
    let cleaned = strip_lrc_timestamps(lyrics);
    let counts = count_scripts(&cleaned);
    let total = counts.total();
    if total < 8 {
        return None;
    }
    let ratio = |n: usize| (n as f32) / (total as f32);
    if ratio(counts.kana) >= 0.08 && counts.kana >= 4 {
        return Some(DetectedLanguage::Ja);
    }
    if ratio(counts.hangul) >= 0.15 && counts.hangul >= 4 {
        return Some(DetectedLanguage::Ko);
    }
    if ratio(counts.cjk) >= 0.20 && counts.cjk >= 4 {
        let canto_ratio = (counts.cantonese_hits as f32) / (counts.cjk as f32);
        if counts.cantonese_hits >= 3 && canto_ratio >= 0.06 {
            return Some(DetectedLanguage::Yue);
        }
        return Some(DetectedLanguage::Zh);
    }
    if ratio(counts.latin) >= 0.60 {
        return Some(DetectedLanguage::En);
    }
    None
}

fn detect_from_tags(tag_language: Option<&str>, genres: &[String]) -> Option<DetectedLanguage> {
    if let Some(tag) = tag_language {
        if let Some(lang) = DetectedLanguage::parse(tag) {
            return Some(lang);
        }
    }
    for genre in genres {
        let lower = genre.to_ascii_lowercase();
        if lower.contains("cantopop") || lower.contains("cantonese") || genre.contains("粤语") {
            return Some(DetectedLanguage::Yue);
        }
        if lower.contains("mandopop") || lower.contains("c-pop") || lower.contains("cpop") {
            return Some(DetectedLanguage::Zh);
        }
        if lower.contains("j-pop")
            || lower.contains("jpop")
            || lower.contains("j-rock")
            || lower.contains("anime")
        {
            return Some(DetectedLanguage::Ja);
        }
        if lower.contains("k-pop") || lower.contains("kpop") {
            return Some(DetectedLanguage::Ko);
        }
        if lower.contains("instrumental") || genre.contains("纯音乐") {
            return Some(DetectedLanguage::Instrumental);
        }
        if let Some(lang) = DetectedLanguage::parse(genre) {
            return Some(lang);
        }
    }
    None
}

fn detect_from_artist(artist_name: &str) -> Option<DetectedLanguage> {
    let counts = count_scripts(artist_name);
    if counts.kana >= 2 {
        return Some(DetectedLanguage::Ja);
    }
    if counts.hangul >= 2 {
        return Some(DetectedLanguage::Ko);
    }
    None
}

/// Detects orthogonal track language from lyrics script distribution, metadata tags/genres,
/// CLAP instrumental probability, and optional artist script hint.
pub fn detect_language(
    lyrics: Option<&str>,
    tag_language: Option<&str>,
    genres: &[String],
    artist_name: Option<&str>,
    clap_instrumental_prob: Option<f32>,
) -> Option<LanguageDetection> {
    let has_meaningful_lyrics = lyrics
        .map(strip_lrc_timestamps)
        .is_some_and(|s| count_scripts(&s).total() >= 8);

    if let Some(text) = lyrics {
        if let Some(lang) = detect_from_lyrics(text) {
            return Some(LanguageDetection {
                language: lang,
                source: "lyrics",
            });
        }
    }
    if let Some(prob) = clap_instrumental_prob {
        if prob >= INSTRUMENTAL_CLAP_THRESHOLD && !has_meaningful_lyrics {
            return Some(LanguageDetection {
                language: DetectedLanguage::Instrumental,
                source: "clap",
            });
        }
    }
    if let Some(lang) = detect_from_tags(tag_language, genres) {
        return Some(LanguageDetection {
            language: lang,
            source: "tag",
        });
    }
    if let Some(artist) = artist_name {
        if let Some(lang) = detect_from_artist(artist) {
            return Some(LanguageDetection {
                language: lang,
                source: "artist",
            });
        }
    }
    None
}

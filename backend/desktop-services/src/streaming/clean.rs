use crate::text_fold::fold_cjk_text;
use regex::Regex;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

pub fn decode_html_entities(input: &str) -> String {
    if !input.contains('&') {
        return input.to_string();
    }
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
}

pub fn clean_title(raw: &str) -> String {
    static BRACKET_NOISE: OnceLock<Regex> = OnceLock::new();
    static PAREN_NOISE: OnceLock<Regex> = OnceLock::new();
    static EM_TAG: OnceLock<Regex> = OnceLock::new();
    static MULTI_SPACE: OnceLock<Regex> = OnceLock::new();

    let decoded = decode_html_entities(raw);
    let no_em = EM_TAG
        .get_or_init(|| Regex::new(r"(?i)</?em[^>]*>").expect("em regex"))
        .replace_all(&decoded, "");
    let bracket_re = BRACKET_NOISE.get_or_init(|| {
        Regex::new(
            r"(?i)[【\[][^】\]]*(?:mv|pv|官方|official|audio|lyric|lyrics|字幕|中日|双语|hi-?res|flac|无损|4k|1080p|hdr|纯享|现场|live\s*house|翻唱|cover|动态歌词|高音质|hires)[^】\]]*[】\]]",
        )
        .expect("bracket noise regex")
    });
    let paren_re = PAREN_NOISE.get_or_init(|| {
        Regex::new(
            r"(?i)[（(][^）)]*(?:official\s*(?:mv|video|audio|lyric)|mv|pv|hi-?res|4k|1080p|字幕|中日|动态歌词|无损)[^）)]*[）)]",
        )
        .expect("paren noise regex")
    });
    let step1 = bracket_re.replace_all(&no_em, " ");
    let step2 = paren_re.replace_all(&step1, " ");
    let collapsed = MULTI_SPACE
        .get_or_init(|| Regex::new(r"\s+").expect("space regex"))
        .replace_all(&step2, " ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        no_em.trim().to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn normalize_match_text(input: &str) -> String {
    let cleaned = clean_title(input);
    let folded = fold_cjk_text(&cleaned);
    folded
        .nfkc()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub fn similarity_score(query: &str, candidate: &str) -> f32 {
    let q = normalize_match_text(query);
    let c = normalize_match_text(candidate);
    if q.is_empty() || c.is_empty() {
        return 0.0;
    }
    if q == c {
        return 1.0;
    }
    if c.contains(&q) {
        let ratio = q.chars().count() as f32 / c.chars().count() as f32;
        return 0.72 + 0.25 * ratio;
    }
    if q.contains(&c) {
        let ratio = c.chars().count() as f32 / q.chars().count() as f32;
        return 0.65 + 0.25 * ratio;
    }
    let q_bigrams = char_bigrams(&q);
    let c_bigrams = char_bigrams(&c);
    if q_bigrams.is_empty() || c_bigrams.is_empty() {
        return 0.0;
    }
    let overlap = q_bigrams.iter().filter(|bg| c_bigrams.contains(bg)).count() as f32;
    (2.0 * overlap) / (q_bigrams.len() + c_bigrams.len()) as f32
}

fn char_bigrams(s: &str) -> Vec<(char, char)> {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() < 2 {
        return Vec::new();
    }
    chars.windows(2).map(|w| (w[0], w[1])).collect()
}

pub fn upgrade_https(url: Option<String>) -> Option<String> {
    url.and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        if let Some(rest) = trimmed.strip_prefix("//") {
            return Some(format!("https://{rest}"));
        }
        if let Some(rest) = trimmed.strip_prefix("http://") {
            return Some(format!("https://{rest}"));
        }
        if trimmed.starts_with("https://") {
            return Some(trimmed.to_string());
        }
        None
    })
}

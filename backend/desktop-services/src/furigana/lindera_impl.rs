use crate::furigana::{
    contains_kanji, format_ruby_token, has_japanese, has_kana, kana_to_romaji,
    katakana_to_hiragana, RomajiToken, TextToken,
};
use lindera::analysis::tokenizer::Tokenizer;
use lindera::dictionary::load_dictionary;
use lindera::mode::Mode;
use lindera::segmenter::Segmenter;
use std::sync::OnceLock;

fn tokenizer() -> Option<&'static Tokenizer> {
    static TOK: OnceLock<Option<Tokenizer>> = OnceLock::new();
    TOK.get_or_init(|| {
        let dict = load_dictionary("embedded://ipadic").ok()?;
        let segmenter = Segmenter::new(Mode::Normal, dict, None);
        Some(Tokenizer::new(segmenter))
    })
    .as_ref()
}

struct AnalyzedToken {
    surface: String,
    reading_hira: String,
    pronunciation_hira: String,
    start_utf16: usize,
    end_utf16: usize,
}

fn analyze(text: &str) -> Vec<AnalyzedToken> {
    let Some(tok) = tokenizer() else {
        return Vec::new();
    };
    let Ok(mut tokens) = tok.tokenize(text) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(tokens.len());
    let mut cursor_byte = 0usize;
    let mut cursor_utf16 = 0usize;
    for token in tokens.iter_mut() {
        let start_byte = token.byte_start.min(text.len());
        let end_byte = token.byte_end.min(text.len());
        if start_byte > cursor_byte {
            let gap = &text[cursor_byte..start_byte];
            let gap_utf16 = gap.encode_utf16().count();
            out.push(AnalyzedToken {
                surface: gap.to_string(),
                reading_hira: gap.to_string(),
                pronunciation_hira: gap.to_string(),
                start_utf16: cursor_utf16,
                end_utf16: cursor_utf16 + gap_utf16,
            });
            cursor_utf16 += gap_utf16;
        }
        let surface = token.surface.to_string();
        let utf16_len = surface.encode_utf16().count();
        let start_utf16 = cursor_utf16;
        cursor_utf16 += utf16_len;
        cursor_byte = end_byte.max(cursor_byte);

        // IPADIC details: [0]=pos, ..., [7]=reading (katakana), [8]=pronunciation (katakana)
        let details = token.details();
        let reading_raw = details
            .get(7)
            .copied()
            .filter(|s| !s.is_empty() && *s != "*")
            .unwrap_or(&surface);
        let pron_raw = details
            .get(8)
            .copied()
            .filter(|s| !s.is_empty() && *s != "*")
            .unwrap_or(reading_raw);

        let reading_hira = katakana_to_hiragana(reading_raw);
        let pronunciation_hira = katakana_to_hiragana(pron_raw);

        out.push(AnalyzedToken {
            surface,
            reading_hira,
            pronunciation_hira,
            start_utf16,
            end_utf16: cursor_utf16,
        });
    }
    if cursor_byte < text.len() {
        let tail = &text[cursor_byte..];
        let tail_utf16 = tail.encode_utf16().count();
        out.push(AnalyzedToken {
            surface: tail.to_string(),
            reading_hira: tail.to_string(),
            pronunciation_hira: tail.to_string(),
            start_utf16: cursor_utf16,
            end_utf16: cursor_utf16 + tail_utf16,
        });
    }
    out
}

pub fn convert_furigana(text: &str) -> String {
    if text.is_empty() || !has_kana(text) {
        return text.to_string();
    }
    convert_furigana_inner(text)
}

pub fn convert_furigana_fragment(text: &str) -> String {
    if text.is_empty() || !has_japanese(text) {
        return text.to_string();
    }
    convert_furigana_inner(text)
}

fn convert_furigana_inner(text: &str) -> String {
    let tokens = analyze(text);
    if tokens.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len() * 2);
    for t in tokens {
        if contains_kanji(&t.surface) && !t.reading_hira.is_empty() && t.reading_hira != t.surface {
            out.push_str(&format_ruby_token(&t.surface, &t.reading_hira));
        } else {
            out.push_str(&t.surface);
        }
    }
    out
}

pub fn convert_romaji(text: &str) -> String {
    if text.is_empty() || !has_kana(text) {
        return String::new();
    }
    let tokens = analyze(text);
    let mut out = String::with_capacity(text.len() * 2);
    for t in tokens {
        if has_japanese(&t.surface) {
            let romaji = kana_to_romaji(&t.pronunciation_hira);
            if !romaji.trim().is_empty() {
                if !out.is_empty() && !out.ends_with(' ') {
                    out.push(' ');
                }
                out.push_str(romaji.trim());
            }
        } else {
            out.push_str(&t.surface);
        }
    }
    out.trim().to_string()
}

pub fn parse_lyrics_text_tokens(text: &str) -> Vec<TextToken> {
    if text.is_empty() || !has_japanese(text) {
        return Vec::new();
    }
    analyze(text)
        .into_iter()
        .map(|t| TextToken {
            start_char: t.start_utf16,
            end_char: t.end_utf16,
            text: t.surface,
        })
        .collect()
}

pub fn convert_romaji_tokens(text: &str) -> Vec<RomajiToken> {
    if text.is_empty() || !has_kana(text) {
        return Vec::new();
    }
    analyze(text)
        .into_iter()
        .map(|t| {
            let romaji = if has_japanese(&t.surface) {
                kana_to_romaji(&t.pronunciation_hira)
            } else {
                t.surface.clone()
            };
            RomajiToken {
                start_char: t.start_utf16,
                end_char: t.end_utf16,
                text: t.surface,
                romaji,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lindera_generates_furigana_romaji_and_utf16_tokens() {
        assert_eq!(convert_furigana("中文漢字"), "中文漢字");
        let ruby = convert_furigana("君の名は");
        assert!(ruby.contains("<ruby>"), "expected ruby markup, got: {ruby}");
        assert!(ruby.contains("<rt>"), "expected rt markup, got: {ruby}");

        let romaji = convert_romaji("君の名は");
        assert!(romaji.contains("kimi"), "got: {romaji}");

        let mixed = "🎵 君の名は world";
        let tokens = parse_lyrics_text_tokens(mixed);
        let reconstructed: String = tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(reconstructed, mixed);
        assert_eq!(
            tokens.last().unwrap().end_char,
            mixed.encode_utf16().count()
        );

        let romaji_tokens = convert_romaji_tokens(mixed);
        let r_reconstructed: String = romaji_tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(r_reconstructed, mixed);
    }
}

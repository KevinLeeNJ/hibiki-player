#[cfg(target_os = "macos")]
mod macos;

use serde::Deserialize;
#[cfg(target_os = "macos")]
use serde::Serialize;
use serde_json::{json, Value};

#[cfg(target_os = "macos")]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextToken {
    pub start_char: usize,
    pub end_char: usize,
    pub text: String,
}

#[cfg(target_os = "macos")]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RomajiToken {
    pub start_char: usize,
    pub end_char: usize,
    pub text: String,
    pub romaji: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JapaneseLyricsRequest {
    pub op: String,
    pub text: String,
}

pub fn execute(params: Option<&Value>) -> Result<Value, (&'static str, &'static str)> {
    let request: JapaneseLyricsRequest = params
        .cloned()
        .ok_or(("INVALID_REQUEST", "Missing japaneseLyrics params"))
        .and_then(|v| {
            serde_json::from_value(v)
                .map_err(|_| ("INVALID_REQUEST", "Invalid japaneseLyrics params"))
        })?;

    #[cfg(target_os = "macos")]
    {
        let result = match request.op.as_str() {
            "convertFurigana" => json!(macos::convert_furigana(&request.text)),
            "convertFuriganaFragment" => json!(macos::convert_furigana_fragment(&request.text)),
            "convertRomaji" => json!(macos::convert_romaji(&request.text)),
            "parseLyricsTextTokens" => json!(macos::parse_lyrics_text_tokens(&request.text)),
            "convertRomajiTokens" => json!(macos::convert_romaji_tokens(&request.text)),
            _ => return Err(("INVALID_REQUEST", "Unsupported japaneseLyrics op")),
        };
        Ok(json!({
            "method": "japaneseLyrics",
            "supported": true,
            "result": result,
        }))
    }

    #[cfg(not(target_os = "macos"))]
    {
        let result = match request.op.as_str() {
            "convertFurigana" => json!(music_desktop_services::furigana::convert_furigana(
                &request.text
            )),
            "convertFuriganaFragment" => json!(
                music_desktop_services::furigana::convert_furigana_fragment(&request.text)
            ),
            "convertRomaji" => json!(music_desktop_services::furigana::convert_romaji(
                &request.text
            )),
            "parseLyricsTextTokens" => json!(
                music_desktop_services::furigana::parse_lyrics_text_tokens(&request.text)
            ),
            "convertRomajiTokens" => json!(
                music_desktop_services::furigana::convert_romaji_tokens(&request.text)
            ),
            _ => return Err(("INVALID_REQUEST", "Unsupported japaneseLyrics op")),
        };
        Ok(json!({
            "method": "japaneseLyrics",
            "supported": true,
            "result": result,
        }))
    }
}

#[cfg(target_os = "macos")]
pub fn is_kana(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{309F}' | '\u{30A0}'..='\u{30FF}' | '\u{31F0}'..='\u{31FF}')
}

#[cfg(any(target_os = "macos", test))]
pub fn is_kanji(c: char) -> bool {
    matches!(
        c,
        '\u{4E00}'..='\u{9FFF}' | '\u{3400}'..='\u{4DBF}' | '\u{3005}' | '\u{3007}'
    )
}

#[cfg(target_os = "macos")]
pub fn has_kana(text: &str) -> bool {
    text.chars().any(is_kana)
}

#[cfg(target_os = "macos")]
pub fn has_japanese(text: &str) -> bool {
    text.chars().any(|c| is_kana(c) || is_kanji(c))
}

#[cfg(target_os = "macos")]
pub fn contains_kanji(text: &str) -> bool {
    text.chars().any(is_kanji)
}

#[cfg(target_os = "macos")]
pub fn contains_katakana(text: &str) -> bool {
    text.chars().any(|c| matches!(c, '\u{30A0}'..='\u{30FF}'))
}

/// Strips shared leading/trailing hiragana okurigana so only the kanji stem
/// receives `<ruby>` furigana markup, matching Kuroshiro output.
#[cfg(any(target_os = "macos", test))]
pub fn format_ruby_token(surface: &str, reading: &str) -> String {
    let s_chars: Vec<char> = surface.chars().collect();
    let r_chars: Vec<char> = reading.chars().collect();

    let mut prefix = 0usize;
    while prefix < s_chars.len()
        && prefix < r_chars.len()
        && !is_kanji(s_chars[prefix])
        && s_chars[prefix] == r_chars[prefix]
    {
        prefix += 1;
    }

    let mut suffix = 0usize;
    while suffix < s_chars.len() - prefix
        && suffix < r_chars.len() - prefix
        && !is_kanji(s_chars[s_chars.len() - 1 - suffix])
        && s_chars[s_chars.len() - 1 - suffix] == r_chars[r_chars.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let s_mid: String = s_chars[prefix..s_chars.len() - suffix].iter().collect();
    let r_mid: String = r_chars[prefix..r_chars.len() - suffix].iter().collect();
    if s_mid.is_empty() || r_mid.is_empty() || s_mid == r_mid {
        return surface.to_string();
    }

    let pre: String = s_chars[..prefix].iter().collect();
    let post: String = s_chars[s_chars.len() - suffix..].iter().collect();
    format!("{pre}<ruby>{s_mid}<rp>(</rp><rt>{r_mid}</rt><rp>)</rp></ruby>{post}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ruby_formatting_strips_okurigana_cleanly() {
        assert_eq!(
            format_ruby_token("食べて", "たべて"),
            "<ruby>食<rp>(</rp><rt>た</rt><rp>)</rp></ruby>べて"
        );
        assert_eq!(
            format_ruby_token("お休み", "おやすみ"),
            "お<ruby>休<rp>(</rp><rt>やす</rt><rp>)</rp></ruby>み"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_cf_string_tokenizer_handles_kanji_pure_chinese_and_utf16_offsets() {
        assert_eq!(macos::convert_furigana("中文漢字"), "中文漢字");
        let ruby = macos::convert_furigana("君の名は");
        assert!(ruby.contains("<ruby>"), "expected ruby markup, got: {ruby}");
        assert!(ruby.contains("<rt>"), "expected rt markup, got: {ruby}");

        let romaji = macos::convert_romaji("君の名は");
        assert!(!romaji.is_empty());

        let mixed = "🎵 君の名は world";
        let tokens = macos::parse_lyrics_text_tokens(mixed);
        let reconstructed: String = tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(reconstructed, mixed);
        assert_eq!(
            tokens.last().unwrap().end_char,
            mixed.encode_utf16().count()
        );

        let romaji_tokens = macos::convert_romaji_tokens(mixed);
        let r_reconstructed: String = romaji_tokens.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(r_reconstructed, mixed);
    }
}

#[cfg(target_os = "macos")]
mod macos;

use serde::Deserialize;
use serde_json::{json, Value};

#[cfg(target_os = "macos")]
pub use music_desktop_services::furigana::{
    contains_kanji, has_japanese, has_kana, is_kana, RomajiToken, TextToken,
};
#[cfg(any(target_os = "macos", test))]
pub use music_desktop_services::furigana::{format_ruby_token, is_kanji};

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
    use macos as provider;
    #[cfg(not(target_os = "macos"))]
    use music_desktop_services::furigana as provider;

    let text = &request.text;
    let result = match request.op.as_str() {
        "convertFurigana" => json!(provider::convert_furigana(text)),
        "convertFuriganaFragment" => json!(provider::convert_furigana_fragment(text)),
        "convertRomaji" => json!(provider::convert_romaji(text)),
        "parseLyricsTextTokens" => json!(provider::parse_lyrics_text_tokens(text)),
        "convertRomajiTokens" => json!(provider::convert_romaji_tokens(text)),
        _ => return Err(("INVALID_REQUEST", "Unsupported japaneseLyrics op")),
    };
    Ok(json!({ "supported": true, "result": result }))
}

#[cfg(target_os = "macos")]
pub fn contains_katakana(text: &str) -> bool {
    text.chars().any(|c| matches!(c, '\u{30A0}'..='\u{30FF}'))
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

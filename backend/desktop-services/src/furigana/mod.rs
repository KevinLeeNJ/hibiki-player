#[cfg(not(target_os = "macos"))]
mod lindera_impl;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextToken {
    pub start_char: usize,
    pub end_char: usize,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RomajiToken {
    pub start_char: usize,
    pub end_char: usize,
    pub text: String,
    pub romaji: String,
}

pub fn is_kana(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{309F}' | '\u{30A0}'..='\u{30FF}' | '\u{31F0}'..='\u{31FF}')
}

pub fn is_kanji(c: char) -> bool {
    matches!(
        c,
        '\u{4E00}'..='\u{9FFF}' | '\u{3400}'..='\u{4DBF}' | '\u{3005}' | '\u{3007}'
    )
}

pub fn has_kana(text: &str) -> bool {
    text.chars().any(is_kana)
}

pub fn has_japanese(text: &str) -> bool {
    text.chars().any(|c| is_kana(c) || is_kanji(c))
}

pub fn contains_kanji(text: &str) -> bool {
    text.chars().any(is_kanji)
}

pub fn katakana_to_hiragana(text: &str) -> String {
    text.chars()
        .map(|c| match c as u32 {
            0x30A1..=0x30F6 => char::from_u32(c as u32 - 0x60).unwrap_or(c),
            _ => c,
        })
        .collect()
}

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

/// Modified Hepburn kana -> romaji conversion matching Kuroshiro's `kanaToRomaji`.
pub fn kana_to_romaji(input: &str) -> String {
    let hira = katakana_to_hiragana(input);
    let chars: Vec<char> = hira.chars().collect();
    let mut out = String::with_capacity(hira.len() * 2);
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c == 'っ' {
            if let Some(next_romaji) = peek_romaji(&chars, i + 1) {
                if let Some(first) = next_romaji.chars().next() {
                    if first == 'c' {
                        out.push('t');
                    } else if first.is_ascii_alphabetic() {
                        out.push(first);
                    }
                }
            }
            i += 1;
            continue;
        }
        if c == 'ー' {
            if let Some(last) = out.chars().last() {
                if matches!(last, 'a' | 'i' | 'u' | 'e' | 'o') {
                    out.push(last);
                }
            }
            i += 1;
            continue;
        }
        if i + 1 < chars.len() {
            if let Some(digraph) = lookup_digraph(c, chars[i + 1]) {
                out.push_str(digraph);
                i += 2;
                continue;
            }
        }
        if let Some(single) = lookup_monograph(c) {
            out.push_str(single);
        } else {
            out.push(c);
        }
        i += 1;
    }
    out
}

fn peek_romaji(chars: &[char], idx: usize) -> Option<&'static str> {
    if idx >= chars.len() {
        return None;
    }
    if idx + 1 < chars.len() {
        if let Some(d) = lookup_digraph(chars[idx], chars[idx + 1]) {
            return Some(d);
        }
    }
    lookup_monograph(chars[idx])
}

fn lookup_digraph(a: char, b: char) -> Option<&'static str> {
    Some(match (a, b) {
        ('き', 'ゃ') => "kya",
        ('き', 'ゅ') => "kyu",
        ('き', 'ょ') => "kyo",
        ('し', 'ゃ') => "sha",
        ('し', 'ゅ') => "shu",
        ('し', 'ょ') => "sho",
        ('ち', 'ゃ') => "cha",
        ('ち', 'ゅ') => "chu",
        ('ち', 'ょ') => "cho",
        ('に', 'ゃ') => "nya",
        ('に', 'ゅ') => "nyu",
        ('に', 'ょ') => "nyo",
        ('ひ', 'ゃ') => "hya",
        ('ひ', 'ゅ') => "hyu",
        ('ひ', 'ょ') => "hyo",
        ('み', 'ゃ') => "mya",
        ('み', 'ゅ') => "myu",
        ('み', 'ょ') => "myo",
        ('り', 'ゃ') => "rya",
        ('り', 'ゅ') => "ryu",
        ('り', 'ょ') => "ryo",
        ('ぎ', 'ゃ') => "gya",
        ('ぎ', 'ゅ') => "gyu",
        ('ぎ', 'ょ') => "gyo",
        ('じ', 'ゃ') => "ja",
        ('じ', 'ゅ') => "ju",
        ('じ', 'ょ') => "jo",
        ('び', 'ゃ') => "bya",
        ('び', 'ゅ') => "byu",
        ('び', 'ょ') => "byo",
        ('ぴ', 'ゃ') => "pya",
        ('ぴ', 'ゅ') => "pyu",
        ('ぴ', 'ょ') => "pyo",
        ('ふ', 'ぁ') => "fa",
        ('ふ', 'ぃ') => "fi",
        ('ふ', 'ぇ') => "fe",
        ('ふ', 'ぉ') => "fo",
        ('て', 'ぃ') => "ti",
        ('で', 'ぃ') => "di",
        ('ゔ', 'ぁ') => "va",
        ('ゔ', 'ぃ') => "vi",
        ('ゔ', 'ぇ') => "ve",
        ('ゔ', 'ぉ') => "vo",
        _ => return None,
    })
}

fn lookup_monograph(c: char) -> Option<&'static str> {
    Some(match c {
        'あ' => "a",
        'い' => "i",
        'う' => "u",
        'え' => "e",
        'お' => "o",
        'か' => "ka",
        'き' => "ki",
        'く' => "ku",
        'け' => "ke",
        'こ' => "ko",
        'さ' => "sa",
        'し' => "shi",
        'す' => "su",
        'せ' => "se",
        'そ' => "so",
        'た' => "ta",
        'ち' => "chi",
        'つ' => "tsu",
        'て' => "te",
        'と' => "to",
        'な' => "na",
        'に' => "ni",
        'ぬ' => "nu",
        'ね' => "ne",
        'の' => "no",
        'は' => "ha",
        'ひ' => "hi",
        'ふ' => "fu",
        'へ' => "he",
        'ほ' => "ho",
        'ま' => "ma",
        'み' => "mi",
        'む' => "mu",
        'め' => "me",
        'も' => "mo",
        'や' => "ya",
        'ゆ' => "yu",
        'よ' => "yo",
        'ら' => "ra",
        'り' => "ri",
        'る' => "ru",
        'れ' => "re",
        'ろ' => "ro",
        'わ' => "wa",
        'ゐ' => "wi",
        'ゑ' => "we",
        'を' => "wo",
        'ん' => "n",
        'が' => "ga",
        'ぎ' => "gi",
        'ぐ' => "gu",
        'げ' => "ge",
        'ご' => "go",
        'ざ' => "za",
        'じ' => "ji",
        'ず' => "zu",
        'ぜ' => "ze",
        'ぞ' => "zo",
        'だ' => "da",
        'ぢ' => "ji",
        'づ' => "zu",
        'デ' | 'で' => "de",
        'ど' => "do",
        'ば' => "ba",
        'び' => "bi",
        'ぶ' => "bu",
        'べ' => "be",
        'ぼ' => "bo",
        'ぱ' => "pa",
        'ぴ' => "pi",
        'ぷ' => "pu",
        'ぺ' => "pe",
        'ぽ' => "po",
        'ぁ' => "a",
        'ぃ' => "i",
        'ぅ' => "u",
        'ぇ' => "e",
        'ぉ' => "o",
        'ゃ' => "ya",
        'ゅ' => "yu",
        'ょ' => "yo",
        'ゔ' => "vu",
        _ => return None,
    })
}

#[cfg(not(target_os = "macos"))]
pub use lindera_impl::{
    convert_furigana, convert_furigana_fragment, convert_romaji, convert_romaji_tokens,
    parse_lyrics_text_tokens,
};

#[cfg(target_os = "macos")]
pub fn convert_furigana(text: &str) -> String {
    text.to_string()
}

#[cfg(target_os = "macos")]
pub fn convert_furigana_fragment(text: &str) -> String {
    text.to_string()
}

#[cfg(target_os = "macos")]
pub fn convert_romaji(_text: &str) -> String {
    String::new()
}

#[cfg(target_os = "macos")]
pub fn parse_lyrics_text_tokens(_text: &str) -> Vec<TextToken> {
    Vec::new()
}

#[cfg(target_os = "macos")]
pub fn convert_romaji_tokens(_text: &str) -> Vec<RomajiToken> {
    Vec::new()
}

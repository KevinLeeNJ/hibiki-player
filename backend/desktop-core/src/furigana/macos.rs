use std::ffi::c_void;
use std::ptr;

use super::{
    contains_kanji, contains_katakana, format_ruby_token, has_japanese, has_kana, RomajiToken,
    TextToken,
};

type CFAllocatorRef = *const c_void;
type CFIndex = isize;
type CFOptionFlags = usize;
type CFStringRef = *const c_void;
type CFMutableStringRef = *mut c_void;
type CFLocaleRef = *const c_void;
type CFStringTokenizerRef = *mut c_void;
type CFTypeRef = *const c_void;
type Boolean = u8;

#[repr(C)]
#[derive(Clone, Copy)]
struct CFRange {
    location: CFIndex,
    length: CFIndex,
}

const K_CF_STRING_TOKENIZER_UNIT_WORD_BOUNDARY: CFOptionFlags = 0;
const K_CF_STRING_TOKENIZER_ATTR_LATIN_TRANSCRIPTION: CFOptionFlags = 1 << 16;

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: CFTypeRef);
    fn CFStringCreateWithCharacters(
        alloc: CFAllocatorRef,
        chars: *const u16,
        num_chars: CFIndex,
    ) -> CFStringRef;
    fn CFStringCreateMutableCopy(
        alloc: CFAllocatorRef,
        max_length: CFIndex,
        the_string: CFStringRef,
    ) -> CFMutableStringRef;
    fn CFStringGetLength(the_string: CFStringRef) -> CFIndex;
    fn CFStringGetCharacters(the_string: CFStringRef, range: CFRange, buffer: *mut u16);
    fn CFStringTransform(
        string: CFMutableStringRef,
        range: *mut CFRange,
        transform: CFStringRef,
        reverse: Boolean,
    ) -> Boolean;
    fn CFLocaleCreate(alloc: CFAllocatorRef, locale_identifier: CFStringRef) -> CFLocaleRef;
    fn CFStringTokenizerCreate(
        alloc: CFAllocatorRef,
        string: CFStringRef,
        range: CFRange,
        options: CFOptionFlags,
        locale: CFLocaleRef,
    ) -> CFStringTokenizerRef;
    fn CFStringTokenizerAdvanceToNextToken(tokenizer: CFStringTokenizerRef) -> CFOptionFlags;
    fn CFStringTokenizerGetCurrentTokenRange(tokenizer: CFStringTokenizerRef) -> CFRange;
    fn CFStringTokenizerCopyCurrentTokenAttribute(
        tokenizer: CFStringTokenizerRef,
        attribute: CFOptionFlags,
    ) -> CFTypeRef;
}

struct CfGuard(CFTypeRef);

impl Drop for CfGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) };
        }
    }
}

fn cf_string_from_str(text: &str) -> Option<(CfGuard, Vec<u16>)> {
    let utf16: Vec<u16> = text.encode_utf16().collect();
    let ptr = unsafe {
        CFStringCreateWithCharacters(ptr::null(), utf16.as_ptr(), utf16.len() as CFIndex)
    };
    if ptr.is_null() {
        return None;
    }
    Some((CfGuard(ptr), utf16))
}

fn cf_string_to_rust(cf_str: CFStringRef) -> String {
    if cf_str.is_null() {
        return String::new();
    }
    let len = unsafe { CFStringGetLength(cf_str) };
    if len <= 0 {
        return String::new();
    }
    let mut buf = vec![0u16; len as usize];
    unsafe {
        CFStringGetCharacters(
            cf_str,
            CFRange {
                location: 0,
                length: len,
            },
            buf.as_mut_ptr(),
        );
    }
    String::from_utf16_lossy(&buf)
}

fn transform_cf_string(source: CFStringRef, transform_id: &str) -> String {
    if source.is_null() {
        return String::new();
    }
    let Some((id_guard, _)) = cf_string_from_str(transform_id) else {
        return cf_string_to_rust(source);
    };
    let mutable = unsafe { CFStringCreateMutableCopy(ptr::null(), 0, source) };
    if mutable.is_null() {
        return cf_string_to_rust(source);
    }
    let _mutable_guard = CfGuard(mutable);
    unsafe {
        CFStringTransform(mutable, ptr::null_mut(), id_guard.0, 0);
    }
    cf_string_to_rust(mutable)
}

struct TokenizedPart {
    start_utf16: usize,
    end_utf16: usize,
    surface: String,
    hiragana: String,
    romaji: String,
}

fn tokenize_japanese(text: &str, need_hiragana: bool, need_romaji: bool) -> Vec<TokenizedPart> {
    let Some((cf_text, utf16)) = cf_string_from_str(text) else {
        return Vec::new();
    };
    let Some((cf_ja, _)) = cf_string_from_str("ja") else {
        return Vec::new();
    };
    let locale = unsafe { CFLocaleCreate(ptr::null(), cf_ja.0) };
    if locale.is_null() {
        return Vec::new();
    }
    let _locale_guard = CfGuard(locale);
    let full_range = CFRange {
        location: 0,
        length: utf16.len() as CFIndex,
    };
    let tokenizer = unsafe {
        CFStringTokenizerCreate(
            ptr::null(),
            cf_text.0,
            full_range,
            K_CF_STRING_TOKENIZER_UNIT_WORD_BOUNDARY,
            locale,
        )
    };
    if tokenizer.is_null() {
        return Vec::new();
    }
    let _tok_guard = CfGuard(tokenizer);

    let mut parts = Vec::new();
    let mut cursor = 0usize;

    loop {
        let token_type = unsafe { CFStringTokenizerAdvanceToNextToken(tokenizer) };
        if token_type == 0 {
            break;
        }
        let range = unsafe { CFStringTokenizerGetCurrentTokenRange(tokenizer) };
        if range.location < 0 || range.length <= 0 {
            continue;
        }
        let start = (range.location as usize).min(utf16.len());
        let end = (start + range.length as usize).min(utf16.len());
        if start > cursor {
            let gap = String::from_utf16_lossy(&utf16[cursor..start]);
            parts.push(TokenizedPart {
                start_utf16: cursor,
                end_utf16: start,
                hiragana: gap.clone(),
                romaji: gap.clone(),
                surface: gap,
            });
        }
        let surface = String::from_utf16_lossy(&utf16[start..end]);
        let mut hiragana = String::new();
        let mut romaji = String::new();

        if has_japanese(&surface) {
            let attr = unsafe {
                CFStringTokenizerCopyCurrentTokenAttribute(
                    tokenizer,
                    K_CF_STRING_TOKENIZER_ATTR_LATIN_TRANSCRIPTION,
                )
            };
            if !attr.is_null() {
                let _attr_guard = CfGuard(attr);
                if need_hiragana {
                    hiragana = transform_cf_string(attr, "Latin-Hiragana");
                }
                if need_romaji {
                    romaji = transform_cf_string(attr, "Latin-ASCII");
                }
            }
        }
        if hiragana.is_empty() && need_hiragana {
            hiragana = surface.clone();
        }
        if romaji.is_empty() && need_romaji {
            romaji = surface.clone();
        }
        parts.push(TokenizedPart {
            start_utf16: start,
            end_utf16: end,
            surface,
            hiragana,
            romaji,
        });
        cursor = end;
    }

    if cursor < utf16.len() {
        let tail = String::from_utf16_lossy(&utf16[cursor..]);
        parts.push(TokenizedPart {
            start_utf16: cursor,
            end_utf16: utf16.len(),
            hiragana: tail.clone(),
            romaji: tail.clone(),
            surface: tail,
        });
    }

    parts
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
    let parts = tokenize_japanese(text, true, false);
    if parts.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len() * 2);
    for part in parts {
        if contains_kanji(&part.surface)
            && !part.hiragana.is_empty()
            && part.hiragana != part.surface
            && !contains_katakana(&part.hiragana)
        {
            out.push_str(&format_ruby_token(&part.surface, &part.hiragana));
        } else {
            out.push_str(&part.surface);
        }
    }
    out
}

pub fn convert_romaji(text: &str) -> String {
    if text.is_empty() || !has_kana(text) {
        return String::new();
    }
    let parts = tokenize_japanese(text, false, true);
    let mut out = String::with_capacity(text.len() * 2);
    for part in parts {
        if !part.romaji.trim().is_empty() && has_japanese(&part.surface) {
            if !out.is_empty() && !out.ends_with(' ') {
                out.push(' ');
            }
            out.push_str(part.romaji.trim());
        } else {
            out.push_str(&part.surface);
        }
    }
    out.trim().to_string()
}

pub fn parse_lyrics_text_tokens(text: &str) -> Vec<TextToken> {
    if text.is_empty() || !has_japanese(text) {
        return Vec::new();
    }
    tokenize_japanese(text, false, false)
        .into_iter()
        .map(|part| TextToken {
            start_char: part.start_utf16,
            end_char: part.end_utf16,
            text: part.surface,
        })
        .collect()
}

pub fn convert_romaji_tokens(text: &str) -> Vec<RomajiToken> {
    if text.is_empty() || !has_kana(text) {
        return Vec::new();
    }
    tokenize_japanese(text, false, true)
        .into_iter()
        .map(|part| {
            let romaji = if has_japanese(&part.surface) {
                part.romaji
            } else {
                part.surface.clone()
            };
            RomajiToken {
                start_char: part.start_utf16,
                end_char: part.end_utf16,
                text: part.surface,
                romaji,
            }
        })
        .collect()
}

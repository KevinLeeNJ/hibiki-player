use crate::text_fold::fold_cjk_text;
use regex::Regex;
use std::collections::HashSet;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum VersionTag {
    Cover,
    Instrumental,
    Live,
    Remix,
}

#[derive(Clone, Debug, Default)]
pub struct ParsedTitle {
    pub core: String,
    pub embedded_artists: Vec<String>,
    pub variants: Vec<String>,
    pub version_tags: HashSet<VersionTag>,
}

pub fn normalize_match_text(value: &str) -> String {
    let nfkc: String = value.nfkc().collect();
    let lower = nfkc.to_lowercase();
    lower.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn normalize_folded(value: &str) -> String {
    fold_cjk_text(&normalize_match_text(value))
}

pub fn compact_alnum(value: &str) -> String {
    normalize_folded(value)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub fn extract_version_tags(text: &str) -> HashSet<VersionTag> {
    static INST_RE: OnceLock<Regex> = OnceLock::new();
    static COVER_RE: OnceLock<Regex> = OnceLock::new();
    static LIVE_RE: OnceLock<Regex> = OnceLock::new();
    static REMIX_RE: OnceLock<Regex> = OnceLock::new();

    let norm = normalize_folded(text);
    let mut tags = HashSet::new();

    let inst = INST_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:off\s*vocal|instrumental|karaoke|inst\.?)\b|伴奏|纯音乐|オフボーカル")
            .expect("inst re")
    });
    if inst.is_match(&norm) {
        tags.insert(VersionTag::Instrumental);
    }

    let cover = COVER_RE.get_or_init(|| {
        Regex::new(r"(?i)\bcover\b|翻唱|歌ってみた|うたってみた").expect("cover re")
    });
    if cover.is_match(&norm) {
        tags.insert(VersionTag::Cover);
    }

    let live = LIVE_RE
        .get_or_init(|| Regex::new(r"(?i)\blive\b|现场|ライブ|コンサート").expect("live re"));
    if live.is_match(&norm) {
        tags.insert(VersionTag::Live);
    }

    let remix = REMIX_RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(?:remix|arrange|acoustic|piano|orchestra|tv\s*size|short\s*ver|sped\s*up|nightcore|slowed|reverb|bootleg|edit|mix|ver\.?|version)\b|钢琴版|混音|交响",
        )
        .expect("remix re")
    });
    if remix.is_match(&norm) {
        tags.insert(VersionTag::Remix);
    }

    tags
}

fn push_unique(list: &mut Vec<String>, candidate: &str) {
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        return;
    }
    let key = compact_alnum(trimmed);
    if key.is_empty() {
        return;
    }
    if !list.iter().any(|existing| compact_alnum(existing) == key) {
        list.push(trimmed.to_string());
    }
}

fn is_feat_clause(text: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^(?:featuring|feat|ft)\.?\s+").expect("feat clause re"))
        .is_match(text.trim())
}

fn strip_feat_prefix(text: &str) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^(?:featuring|feat|ft)\.?\s+").expect("feat prefix re"))
        .replace(text.trim(), "")
        .trim()
        .to_string()
}

fn is_noise_tag(inner: &str) -> bool {
    static NOISE_RE: OnceLock<Regex> = OnceLock::new();
    NOISE_RE
        .get_or_init(|| {
            Regex::new(
                r"(?i)\b(?:mv|pv|official|audio|lyric|lyrics|hi-?res|flac|4k|1080p|hdr|sub|subs)\b|官方|字幕|中日|双语|无损|动态歌词|高音质|纯享|op|ed|ost",
            )
            .expect("noise tag re")
        })
        .is_match(inner)
}

fn handle_bracket_content(
    inner: &str,
    is_square: bool,
    embedded_artists: &mut Vec<String>,
    variants: &mut Vec<String>,
    tags: &mut HashSet<VersionTag>,
) {
    let trimmed = inner.trim();
    if trimmed.is_empty() {
        return;
    }
    if is_feat_clause(trimmed) {
        for tok in artist_tokens(&strip_feat_prefix(trimmed)) {
            push_unique(embedded_artists, &tok);
        }
        return;
    }
    let found_tags = extract_version_tags(trimmed);
    if !found_tags.is_empty() {
        tags.extend(found_tags);
        return;
    }
    if is_noise_tag(trimmed) {
        return;
    }
    // For square/corner brackets like 【初音ミク】 or [Artist], treat as auxiliary
    // artist hint without polluting core title; for parentheses (译名), treat as title variant.
    if is_square {
        push_unique(embedded_artists, trimmed);
    } else {
        push_unique(variants, trimmed);
    }
}

pub fn parse_title_structure(raw: &str) -> ParsedTitle {
    static SQUARE_RE: OnceLock<Regex> = OnceLock::new();
    static PAREN_RE: OnceLock<Regex> = OnceLock::new();
    static INLINE_FEAT_RE: OnceLock<Regex> = OnceLock::new();
    static TILDE_RE: OnceLock<Regex> = OnceLock::new();
    static SEP_RE: OnceLock<Regex> = OnceLock::new();

    let mut embedded_artists = Vec::new();
    let mut variants = Vec::new();
    let mut version_tags = extract_version_tags(raw);

    let trimmed_raw = raw.trim();
    if trimmed_raw.is_empty() {
        return ParsedTitle::default();
    }
    push_unique(&mut variants, trimmed_raw);

    let square_re =
        SQUARE_RE.get_or_init(|| Regex::new(r"[【\[]([^】\]]+)[】\]]").expect("square re"));
    let without_square = square_re
        .replace_all(trimmed_raw, |caps: &regex::Captures<'_>| {
            if let Some(m) = caps.get(1) {
                handle_bracket_content(
                    m.as_str(),
                    true,
                    &mut embedded_artists,
                    &mut variants,
                    &mut version_tags,
                );
            }
            " "
        })
        .into_owned();

    let paren_re =
        PAREN_RE.get_or_init(|| Regex::new(r"[（(]([^（）()]+)[）)]").expect("paren re"));
    let without_paren = paren_re
        .replace_all(&without_square, |caps: &regex::Captures<'_>| {
            if let Some(m) = caps.get(1) {
                handle_bracket_content(
                    m.as_str(),
                    false,
                    &mut embedded_artists,
                    &mut variants,
                    &mut version_tags,
                );
            }
            " "
        })
        .into_owned();

    let feat_re = INLINE_FEAT_RE.get_or_init(|| {
        Regex::new(r"(?i)\s+(?:featuring|feat|ft)\.?\s+(.+)$").expect("inline feat re")
    });
    let without_feat = if let Some(caps) = feat_re.captures(&without_paren) {
        if let Some(m) = caps.get(1) {
            for tok in artist_tokens(m.as_str()) {
                push_unique(&mut embedded_artists, &tok);
            }
        }
        let full = caps.get(0).map_or(without_paren.len(), |m| m.start());
        without_paren[..full].trim().to_string()
    } else {
        without_paren.trim().to_string()
    };

    let tilde_re = TILDE_RE.get_or_init(|| Regex::new(r"\s*[～~][^～~]+[～~]\s*").expect("tilde"));
    let without_tilde = tilde_re.replace_all(&without_feat, " ").trim().to_string();
    let core_base = if without_tilde.is_empty() {
        without_feat.clone()
    } else {
        without_tilde
    };

    let sep_re = SEP_RE.get_or_init(|| Regex::new(r"\s+(?:[-－/／|｜])\s+").expect("sep re"));
    let mut core = core_base.clone();
    if sep_re.is_match(&core_base) {
        let parts: Vec<&str> = sep_re
            .split(&core_base)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if let Some(first) = parts.first() {
            core = (*first).to_string();
            for part in parts {
                if extract_version_tags(part).is_empty() && !is_noise_tag(part) {
                    push_unique(&mut variants, part);
                }
            }
        }
    } else {
        // Also handle unspaced slash bilingual titles like "原名/译名".
        let slash_parts: Vec<&str> = core_base
            .split(['/', '／'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if slash_parts.len() >= 2 {
            core = slash_parts[0].to_string();
            for part in slash_parts {
                if extract_version_tags(part).is_empty() && !is_noise_tag(part) {
                    push_unique(&mut variants, part);
                }
            }
        }
    }

    let core_clean = core.split_whitespace().collect::<Vec<_>>().join(" ");
    let final_core = if core_clean.is_empty() {
        trimmed_raw.to_string()
    } else {
        core_clean
    };
    push_unique(&mut variants, &final_core);

    ParsedTitle {
        core: final_core,
        embedded_artists,
        variants,
        version_tags,
    }
}

pub fn artist_tokens(value: &str) -> Vec<String> {
    static SPLIT_RE: OnceLock<Regex> = OnceLock::new();
    static PAREN_RE: OnceLock<Regex> = OnceLock::new();

    let norm = normalize_folded(value);
    if norm.is_empty() {
        return Vec::new();
    }
    let paren_re = PAREN_RE.get_or_init(|| Regex::new(r"[（(]([^（）()]+)[）)]").expect("a paren"));
    let mut raw_parts = Vec::new();
    for caps in paren_re.captures_iter(&norm) {
        if let Some(m) = caps.get(1) {
            raw_parts.push(m.as_str().to_string());
        }
    }
    let without_paren = paren_re.replace_all(&norm, " ");
    let split_re = SPLIT_RE.get_or_init(|| {
        Regex::new(r"[,;/&、・•·×+]|(?:\s+(?:feat\.?|ft\.?|featuring|with|vs\.?)\s+)")
            .expect("artist split re")
    });
    for part in split_re.split(&without_paren) {
        raw_parts.push(part.to_string());
    }
    let mut out = Vec::new();
    for part in raw_parts {
        let tok: String = part.chars().filter(|c| c.is_alphanumeric()).collect();
        if !tok.is_empty() && !out.contains(&tok) {
            out.push(tok);
        }
    }
    out
}

pub fn title_for_match_retry(name: &str) -> Option<String> {
    static HYPHEN_OR_PAREN: OnceLock<Regex> = OnceLock::new();
    static TRAILING_PAREN: OnceLock<Regex> = OnceLock::new();
    static FEAT_RE: OnceLock<Regex> = OnceLock::new();

    let hp =
        HYPHEN_OR_PAREN.get_or_init(|| Regex::new(r"[（(][^（）()]*[）)]|[-－]").expect("hp re"));
    let tp = TRAILING_PAREN.get_or_init(|| {
        Regex::new(
            r"(?i)\s*[（(]([^（）()]*)[）)](\s*[（(](?:feat\.?|ft\.?|featuring)\b[^（）()]*[）)])?\s*$",
        )
        .expect("tp re")
    });
    let feat = FEAT_RE
        .get_or_init(|| Regex::new(r"(?i)\b(?:featuring|feat|ft)\.?\s*[^\s）)]").expect("feat re"));

    let hyphen_idx = hp
        .find_iter(name)
        .find(|m| m.as_str().chars().count() == 1)
        .map(|m| m.start());
    let title = match hyphen_idx {
        Some(idx) => name[..idx].trim(),
        None => name.trim(),
    };
    let stripped = if let Some(cap) = tp.captures(title) {
        let inner = cap.get(1).map_or("", |m| m.as_str());
        if !feat.is_match(inner) {
            let start = cap.get(0).map_or(title.len(), |m| m.start());
            let trailing_feat = cap.get(2).map_or("", |m| m.as_str());
            format!("{}{}", &title[..start], trailing_feat)
                .trim()
                .to_string()
        } else {
            title.to_string()
        }
    } else {
        title.to_string()
    };
    if !stripped.is_empty() && stripped != name.trim() {
        Some(stripped)
    } else {
        None
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum BilibiliMetaSource {
    BgmInfo,
    PartTitle,
    Description,
    #[default]
    VideoTitle,
}

#[derive(Clone, Debug, Default)]
pub struct BilibiliRawMeta<'a> {
    pub bgm_title: Option<&'a str>,
    pub bgm_author: Option<&'a str>,
    pub part_title: Option<&'a str>,
    pub description: Option<&'a str>,
    pub raw_title: &'a str,
    pub up_author: Option<&'a str>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BilibiliExtractedMeta {
    pub title: String,
    pub artist: Option<String>,
    pub up_author_hint: Option<String>,
    pub source_field: BilibiliMetaSource,
}

fn strip_outer_title_quotes(input: &str) -> String {
    let mut s = input.trim();
    for (open, close) in [
        ('《', '》'),
        ('「', '」'),
        ('『', '』'),
        ('“', '”'),
        ('"', '"'),
        ('\'', '\''),
    ] {
        if let Some(inner) = s
            .strip_prefix(open)
            .and_then(|rest| rest.strip_suffix(close))
        {
            s = inner.trim();
        }
    }
    s.to_string()
}

pub fn strip_bilibili_part_prefix(part: &str) -> String {
    static PREFIX_RE: OnceLock<Regex> = OnceLock::new();
    let re = PREFIX_RE.get_or_init(|| {
        Regex::new(
            r"(?i)^\s*(?:[\[(（]\s*\d{1,3}\s*[\])）]\s*[-._、：:\s]*|[pP]\s*\d{1,3}\s*(?:[.\-、：:_]\s*|\s+)|\d{1,3}\s*[.\-、：:_]\s*|\d{2}\s+)",
        )
        .expect("part prefix re")
    });
    let trimmed = part.trim();
    let stripped = re.replace(trimmed, "").trim().to_string();
    strip_outer_title_quotes(&stripped)
}

fn is_generic_part_title(cleaned: &str) -> bool {
    static BARE_INDEX_RE: OnceLock<Regex> = OnceLock::new();
    let lower = cleaned.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    if matches!(
        lower.as_str(),
        "正片" | "视频" | "mv" | "pv" | "full" | "audio" | "音频" | "纯享" | "完整版"
    ) {
        return true;
    }
    BARE_INDEX_RE
        .get_or_init(|| Regex::new(r"^(?:p\d+|\d+)$").expect("bare index re"))
        .is_match(&lower)
}

fn split_title_and_artist(raw: &str) -> (String, Option<String>) {
    static PAIR_RE: OnceLock<Regex> = OnceLock::new();
    let re = PAIR_RE.get_or_init(|| Regex::new(r"\s+[-–—－]\s+").expect("pair sep re"));
    if let Some(m) = re.find(raw) {
        let head = strip_outer_title_quotes(&raw[..m.start()]);
        let tail = strip_outer_title_quotes(&raw[m.end()..]);
        if !head.is_empty() && !tail.is_empty() && extract_version_tags(&tail).is_empty() {
            return (head, Some(tail));
        }
    }
    (strip_outer_title_quotes(raw), None)
}

fn clean_desc_field_value(raw: &str) -> Option<String> {
    let head = raw
        .split(['|', '｜', '\n', '\r'])
        .next()
        .unwrap_or("")
        .trim();
    let unquoted = strip_outer_title_quotes(head);
    let trimmed = unquoted.trim_matches(|c: char| matches!(c, '·' | ',' | '，' | ';' | '；'));
    let cleaned = trimmed.trim();
    (!cleaned.is_empty()).then(|| cleaned.to_string())
}

pub fn extract_bilibili_desc_fields(desc: &str) -> (Option<String>, Option<String>) {
    static TITLE_RE: OnceLock<Regex> = OnceLock::new();
    static ARTIST_RE: OnceLock<Regex> = OnceLock::new();
    let title_re = TITLE_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:歌名|曲名|歌曲|BGM|音乐|Song|Title|Track)\s*[:：]\s*([^\r\n]+)")
            .expect("desc title re")
    });
    let artist_re = ARTIST_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:原唱|演唱|歌手|主唱|Vocal|Artist|Singer)\s*[:：]\s*([^\r\n]+)")
            .expect("desc artist re")
    });
    let mut title = None;
    let mut artist = None;
    for line in desc.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if title.is_none() {
            if let Some(caps) = title_re.captures(trimmed) {
                if let Some(m) = caps.get(1) {
                    title = clean_desc_field_value(m.as_str());
                }
            }
        }
        if artist.is_none() {
            if let Some(caps) = artist_re.captures(trimmed) {
                if let Some(m) = caps.get(1) {
                    artist = clean_desc_field_value(m.as_str());
                }
            }
        }
        if title.is_some() && artist.is_some() {
            break;
        }
    }
    (title, artist)
}

/// Priority: bgm_info -> multi-P part_title -> description patterns -> cleaned video title.
/// Never promotes `up_author` into `artist` so UP主 is never a strict artist constraint.
pub fn extract_bilibili_metadata(raw: &BilibiliRawMeta<'_>) -> BilibiliExtractedMeta {
    let up_author_hint = raw
        .up_author
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let (desc_title, desc_artist) = raw
        .description
        .map(extract_bilibili_desc_fields)
        .unwrap_or((None, None));
    let parsed_part = raw.part_title.and_then(|part| {
        let stripped = strip_bilibili_part_prefix(part);
        if is_generic_part_title(&stripped) {
            None
        } else {
            Some(split_title_and_artist(&stripped))
        }
    });
    let parsed_video = parse_title_structure(raw.raw_title);
    let video_title = strip_outer_title_quotes(&parsed_video.core);
    let video_artist = parsed_video.embedded_artists.first().cloned();

    let (title, primary_artist, source_field) = if let Some(bgm_t) = raw
        .bgm_title
        .map(strip_outer_title_quotes)
        .filter(|s| !s.is_empty())
    {
        let bgm_a = raw
            .bgm_author
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        (bgm_t, bgm_a, BilibiliMetaSource::BgmInfo)
    } else if let Some((pt, pa)) = parsed_part.clone() {
        (pt, pa, BilibiliMetaSource::PartTitle)
    } else if let Some(dt) = desc_title {
        (dt, desc_artist.clone(), BilibiliMetaSource::Description)
    } else {
        let fallback = if video_title.is_empty() {
            raw.raw_title.trim().to_string()
        } else {
            video_title
        };
        (
            fallback,
            video_artist.clone(),
            BilibiliMetaSource::VideoTitle,
        )
    };

    let artist = primary_artist
        .or_else(|| {
            raw.bgm_author
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
        })
        .or_else(|| parsed_part.and_then(|(_, a)| a))
        .or(desc_artist)
        .or(video_artist);

    BilibiliExtractedMeta {
        title,
        artist,
        up_author_hint,
        source_field,
    }
}

pub fn is_bilibili_subtitle_noise(text: &str) -> bool {
    clean_bilibili_subtitle_text(text).is_none()
}

pub fn clean_bilibili_subtitle_text(raw: &str) -> Option<String> {
    static BRACKET_CUE_RE: OnceLock<Regex> = OnceLock::new();
    static NOISE_LINE_RE: OnceLock<Regex> = OnceLock::new();
    static NOTE_CHARS: &[char] = &['♪', '♫', '♬', '🎵', '🎶'];

    let trimmed = raw
        .trim()
        .trim_matches(|c: char| NOTE_CHARS.contains(&c))
        .trim();
    if trimmed.is_empty() {
        return None;
    }
    if !trimmed.chars().any(char::is_alphanumeric) {
        return None;
    }
    let cue_re = BRACKET_CUE_RE.get_or_init(|| {
        Regex::new(
            r"(?i)^[【\[（(]\s*(?:音乐|伴奏|纯音乐|前奏|间奏|尾奏|掌声|笑声|欢呼|BGM|Music|Instrumental|Applause|Laughter|Singing|字幕[^】\]）)]*)\s*[】\]）)]$",
        )
        .expect("bracket cue re")
    });
    if cue_re.is_match(trimmed) {
        return None;
    }
    let noise_re = NOISE_LINE_RE.get_or_init(|| {
        Regex::new(
            r"(?i)(?:一键三连|点赞.{0,6}(?:投币|收藏|关注)|(?:投币|收藏).{0,6}点赞|别忘(?:了|记)?(?:点赞|投币|收藏|关注|订阅|三连)|记得(?:点赞|投币|收藏|关注|订阅|三连|开启小铃铛)|求(?:点赞|投币|收藏|三连|关注)|(?:感谢|谢谢)(?:大家的?)?(?:收看|观看|聆听|支持|点赞)|(?:我们)?下期(?:视频)?(?:再)?见|欢迎(?:来到|收看|观看|订阅)|^(?:大家好|哈喽|嗨|各位)[，,！!。\s]*(?:我是|欢迎|今天)|^字幕(?:制作|校对|翻译|由)\s*[:：]?)",
        )
        .expect("subtitle noise re")
    });
    if noise_re.is_match(trimmed) {
        return None;
    }
    Some(trimmed.to_string())
}

#[cfg(test)]
mod bilibili_parse_tests {
    use super::*;

    #[test]
    fn metadata_priority_and_up_author_is_hint_only() {
        // bgm_info wins over part_title, description, and raw_title
        let from_bgm = extract_bilibili_metadata(&BilibiliRawMeta {
            bgm_title: Some("晴天"),
            bgm_author: Some("周杰伦"),
            part_title: Some("P3 七里香"),
            description: Some("歌名：稻香\n原唱：周杰伦"),
            raw_title: "【合集】经典老歌",
            up_author: Some("搬运UP主"),
        });
        assert_eq!(from_bgm.source_field, BilibiliMetaSource::BgmInfo);
        assert_eq!(from_bgm.title, "晴天");
        assert_eq!(from_bgm.artist.as_deref(), Some("周杰伦"));
        assert_eq!(from_bgm.up_author_hint.as_deref(), Some("搬运UP主"));

        // multi-P part_title strips P3/01. prefix and beats description
        let from_part = extract_bilibili_metadata(&BilibiliRawMeta {
            part_title: Some("P3 兰亭序 - 周杰伦"),
            description: Some("歌名：错的\n原唱：别人"),
            raw_title: "周杰伦精选合集",
            up_author: Some("音乐剪辑UP"),
            ..Default::default()
        });
        assert_eq!(from_part.source_field, BilibiliMetaSource::PartTitle);
        assert_eq!(from_part.title, "兰亭序");
        assert_eq!(from_part.artist.as_deref(), Some("周杰伦"));

        // Bare index part_title is skipped; description wins with Song:/Vocal:
        let from_desc = extract_bilibili_metadata(&BilibiliRawMeta {
            part_title: Some("01"),
            description: Some("Song: Idol\nVocal: YOASOBI | 4K 修复"),
            raw_title: "某随机视频标题",
            up_author: Some("UP主甲"),
            ..Default::default()
        });
        assert_eq!(from_desc.source_field, BilibiliMetaSource::Description);
        assert_eq!(from_desc.title, "Idol");
        assert_eq!(from_desc.artist.as_deref(), Some("YOASOBI"));

        // Falls back to cleaned video title and NEVER promotes up_author into artist
        let from_title = extract_bilibili_metadata(&BilibiliRawMeta {
            raw_title: "[4K] 夜に駆ける (官方MV)",
            up_author: Some("搬运君"),
            ..Default::default()
        });
        assert_eq!(from_title.source_field, BilibiliMetaSource::VideoTitle);
        assert_eq!(from_title.title, "夜に駆ける");
        assert_eq!(from_title.artist, None);
        assert_eq!(from_title.up_author_hint.as_deref(), Some("搬运君"));
    }

    #[test]
    fn subtitle_noise_cleaner_strips_cues_and_keeps_real_and_bilingual_lyrics() {
        for noise in [
            "[音乐]",
            "【伴奏】",
            "（伴奏）",
            "(Music)",
            "♪",
            "♫ ♪",
            "...",
            "喜欢的朋友点赞投币收藏一下",
            "一键三连支持UP主",
            "大家好我是阿明今天带来一首歌",
            "欢迎来到我的频道",
            "感谢收看我们下期再见",
        ] {
            assert!(
                is_bilibili_subtitle_noise(noise),
                "expected noise for: {noise}"
            );
        }

        assert_eq!(
            clean_bilibili_subtitle_text("♪ 故事的小黄花 ♪").as_deref(),
            Some("故事的小黄花")
        );
        assert_eq!(
            clean_bilibili_subtitle_text("君の名は / 你的名字").as_deref(),
            Some("君の名は / 你的名字")
        );
        assert_eq!(
            clean_bilibili_subtitle_text("再见只是为了更好的重逢").as_deref(),
            Some("再见只是为了更好的重逢")
        );
        // Preserves song titles starting with a single digit or year
        assert_eq!(strip_bilibili_part_prefix("7 Years"), "7 Years");
        assert_eq!(strip_bilibili_part_prefix("1989"), "1989");
        assert_eq!(strip_bilibili_part_prefix("01 晴天"), "晴天");
        assert_eq!(strip_bilibili_part_prefix("1. 稻香"), "稻香");
        assert_eq!(strip_bilibili_part_prefix("[02] 七里香"), "七里香");
    }
}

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

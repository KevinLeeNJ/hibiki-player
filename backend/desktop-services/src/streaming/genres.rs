use crate::recommendation::genre_data;
use std::collections::HashMap;

fn is_decade_tag(lowered: &str) -> bool {
    let bytes = lowered.as_bytes();
    if bytes.len() == 3 && bytes[2] == b's' && bytes[0..2].iter().all(u8::is_ascii_digit) {
        return true;
    }
    if bytes.len() == 5 && bytes[4] == b's' && bytes[0..4].iter().all(u8::is_ascii_digit) {
        return true;
    }
    false
}

/// Normalizes a raw genre string to a canonical genre ID defined in
/// `shared-data/genre/taxonomy.json`, dropping URL/path/decade/noise tokens.
pub fn normalize_genre(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let taxonomy = genre_data::taxonomy();
    if taxonomy.is_noise_tag(trimmed) {
        return None;
    }
    let lowered = trimmed.to_ascii_lowercase();
    if is_decade_tag(&lowered) || lowered.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    taxonomy.canonicalize(trimmed).map(str::to_string)
}

/// Splits raw platform genre strings (which may be comma/slash delimited) into clean tags.
/// Drops URL/path garbage before splitting so URL segments never become fake genres.
pub fn split_genre_string(raw: &str) -> Vec<String> {
    let taxonomy = genre_data::taxonomy();
    if taxonomy.is_noise_tag(raw) {
        return Vec::new();
    }
    raw.split([',', '，', '/', '、', ';', '；', '|'])
        .map(str::trim)
        .filter(|s| !s.is_empty() && !taxonomy.is_noise_tag(s))
        .map(String::from)
        .collect()
}

/// Aggregates canonical genre IDs from multiple sources using weighted voting and consensus
/// bonus backed by `shared-data/genre/taxonomy.json`.
pub fn aggregate_genres(batches: &[(String, Vec<String>)], max_out: usize) -> Vec<String> {
    let taxonomy = genre_data::taxonomy();
    let mut scores: HashMap<String, (f32, usize)> = HashMap::new();
    let mut source_seen: HashMap<String, Vec<String>> = HashMap::new();

    for (source, list) in batches {
        let base_w = taxonomy.source_weight(source);
        let src_key = source.trim().to_ascii_lowercase();
        let mut local_seen = Vec::new();
        for (idx, raw) in list.iter().enumerate() {
            for part in split_genre_string(raw) {
                let Some(canon) = normalize_genre(&part) else {
                    continue;
                };
                if local_seen.iter().any(|x| x == &canon) {
                    continue;
                }
                local_seen.push(canon.clone());
                let rank_factor = 1.0 / (1.0 + 0.15 * idx as f32);
                let entry = scores.entry(canon.clone()).or_insert((0.0, 0));
                entry.0 += base_w * rank_factor;
                let srcs = source_seen.entry(canon).or_default();
                if !srcs.contains(&src_key) {
                    srcs.push(src_key.clone());
                    entry.1 = srcs.len();
                }
            }
        }
    }

    let mut ranked: Vec<(String, f32, usize)> = scores
        .into_iter()
        .map(|(genre, (weight, src_count))| {
            let consensus_bonus = if src_count > 1 {
                0.75 * (src_count - 1) as f32
            } else {
                0.0
            };
            (genre, weight + consensus_bonus, src_count)
        })
        .collect();

    ranked.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.2.cmp(&a.2))
            .then_with(|| a.0.cmp(&b.0))
    });

    ranked
        .into_iter()
        .take(max_out.max(1))
        .map(|(g, _, _)| g)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_aliases_and_filters_noise() {
        assert_eq!(normalize_genre("流行"), Some("pop".into()));
        assert_eq!(normalize_genre("J-Pop"), Some("j_pop".into()));
        assert_eq!(normalize_genre("日语流行"), Some("j_pop".into()));
        assert_eq!(normalize_genre("华语流行"), Some("mandopop".into()));
        assert_eq!(normalize_genre("seen live"), None);
        assert_eq!(normalize_genre("2010s"), None);
        assert_eq!(normalize_genre("90s"), None);
        assert_eq!(normalize_genre("favorites"), None);
        assert_eq!(normalize_genre("Http;"), None);
        assert_eq!(normalize_genre("Www.gkyw100.com"), None);
        assert_eq!(normalize_genre("218.30.20.121:5699"), None);
        assert_eq!(normalize_genre("447509769.wma"), None);
        assert_eq!(normalize_genre("运营推荐巴黎奥运2024"), None);
        assert_eq!(normalize_genre("Uploadfiles"), None);
        assert_eq!(normalize_genre("英语"), None);
        assert_eq!(normalize_genre("德语"), None);
        assert_eq!(normalize_genre("Mp3"), None);
        assert!(split_genre_string("http://www.gkyw100.com/yinyue/447509769.wma").is_empty());
        assert!(split_genre_string("http;//www.shav.com.cn/res").is_empty());
    }

    #[test]
    fn aggregate_prefers_multi_source_consensus() {
        let batches = vec![
            (
                "musicbrainz".into(),
                vec!["rock".into(), "seen live".into(), "alternative rock".into()],
            ),
            ("wy".into(), vec!["摇滚".into(), "流行".into()]),
            ("tx".into(), vec!["Rock / Indie Rock".into()]),
        ];
        let result = aggregate_genres(&batches, 3);
        assert_eq!(result[0], "rock");
        assert!(!result.iter().any(|g| g.contains("seen")));
        assert!(result.len() <= 3);
    }
}

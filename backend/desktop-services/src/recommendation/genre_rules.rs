use crate::recommendation::{genre_data, DetectedLanguage, LanguageDetection};
use crate::streaming::genres::split_genre_string;
use crate::streaming::song_match::{first_artist_hint, is_unknown_album, tokenize_artists};

pub const GENRE_MODEL_VERSION: &str = "genre-v2";

const ALLOWED_AUTO_GENRES: &[&str] = &[
    "pop",
    "rock",
    "electronic",
    "hiphop",
    "rnb",
    "jazz",
    "classical",
    "folk",
    "indie",
    "metal",
    "soundtrack",
    "ambient",
    "funk_soul",
    "blues",
    "country",
    "latin",
    "reggae",
    "instrumental",
    "mandopop",
    "cantopop",
    "j_pop",
    "k_pop",
    "anime",
    "game_ost",
    "vocaloid",
];

const POP_FAMILY: &[&str] = &["pop", "mandopop", "cantopop", "j_pop", "k_pop"];
const HIGH_CONF_QQ: &[&str] = &[
    "mandopop",
    "cantopop",
    "folk",
    "country",
    "classical",
    "hiphop",
    "electronic",
    "anime",
    "jazz",
    "metal",
];
const QQ_SPECIFIC_OVER_POP: &[&str] = &[
    "folk",
    "country",
    "classical",
    "hiphop",
    "electronic",
    "anime",
    "jazz",
    "metal",
];

/// Normalizes a raw genre string and folds fine-grained subgenres into the 25 canonical auto genres.
pub fn fold_to_target_genre(raw: &str) -> Option<&'static str> {
    let taxonomy = genre_data::taxonomy();
    let trimmed = raw.trim();
    if trimmed.is_empty() || taxonomy.is_noise_tag(trimmed) {
        return None;
    }
    let id = taxonomy.canonicalize(trimmed)?;
    if let Some(&allowed) = ALLOWED_AUTO_GENRES.iter().find(|&&g| g == id) {
        return Some(allowed);
    }
    let parent = taxonomy.parent_of(id)?;
    ALLOWED_AUTO_GENRES.iter().copied().find(|&g| g == parent)
}

pub fn is_pop_family(genre: &str) -> bool {
    POP_FAMILY.contains(&genre)
}

pub fn is_high_confidence_qq(genre: &str) -> bool {
    HIGH_CONF_QQ.contains(&genre)
}

pub fn refine_pop_genre(genre: &str, lang: Option<LanguageDetection>) -> String {
    if genre != "pop" {
        return genre.to_string();
    }
    match lang.map(|l| l.language) {
        Some(DetectedLanguage::Zh) => "mandopop".into(),
        Some(DetectedLanguage::Yue) => "cantopop".into(),
        Some(DetectedLanguage::Ja) => "j_pop".into(),
        Some(DetectedLanguage::Ko) => "k_pop".into(),
        Some(DetectedLanguage::Instrumental) => "instrumental".into(),
        _ => genre.to_string(),
    }
}

/// Fuses QQ and iTunes folded genres using Scheme E priority rules.
pub fn fuse_qq_and_itunes(itunes: Option<&str>, qq: Option<&str>) -> Option<String> {
    match (itunes, qq) {
        (Some(it), Some(q)) if it == q => Some(it.to_string()),
        (Some(it), Some(q)) if is_pop_family(it) => {
            if QQ_SPECIFIC_OVER_POP.contains(&q) || is_pop_family(q) {
                Some(q.to_string())
            } else {
                Some(it.to_string())
            }
        }
        (Some(it), Some(_)) => Some(it.to_string()),
        (Some(it), None) => Some(it.to_string()),
        (None, Some(q)) => Some(q.to_string()),
        (None, None) => None,
    }
}

pub fn is_vocaloid_track(title: &str, artist: Option<&str>) -> bool {
    let rules = genre_data::language_scene_rules();
    let combined = format!("{} {}", title, artist.unwrap_or("")).to_lowercase();
    if rules
        .voicebanks
        .iter()
        .any(|vb| combined.contains(&vb.to_lowercase()))
        || rules
            .voicebank_markers
            .iter()
            .any(|m| combined.contains(&m.to_lowercase()))
    {
        return true;
    }
    let Some(raw_artist) = artist else {
        return false;
    };
    tokenize_artists(raw_artist).iter().any(|tok| {
        rules
            .exact_artist_voicebanks
            .iter()
            .any(|vb| vb.eq_ignore_ascii_case(tok))
    })
}

pub fn is_explicit_game_ost(title: &str, artist: Option<&str>, album: Option<&str>) -> bool {
    const GAME_STUDIOS: &[&str] = &[
        "塞壬唱片",
        "hoyo-mix",
        "三z studio",
        "mitsukiyo",
        "famishin",
    ];
    const GAME_ALBUM_CUES: &[&str] = &[
        "game ost",
        "game soundtrack",
        "video game",
        "游戏原声",
        "blue archive",
        "绝区零",
        "原神",
        "明日方舟",
        "崩坏",
        "千恋",
    ];
    let art_lc = artist.unwrap_or("").to_lowercase();
    if GAME_STUDIOS.iter().any(|s| art_lc.contains(s)) {
        return true;
    }
    let alb_lc = album.unwrap_or("").to_lowercase();
    if !alb_lc.is_empty() && GAME_ALBUM_CUES.iter().any(|c| alb_lc.contains(c)) {
        return true;
    }
    let title_lc = title.to_lowercase();
    title_lc.contains("game ost") || title_lc.contains("游戏原声")
}

pub fn is_explicit_anime_title(title: &str) -> bool {
    const MARKERS: &[&str] = &[
        "TV动画",
        "TVアニメ",
        "动画插曲",
        "动画片尾曲",
        "动画片头曲",
        "动画主题曲",
    ];
    MARKERS.iter().any(|m| title.contains(m))
}

pub fn is_generic_artist(artist: Option<&str>) -> bool {
    let Some(primary) = first_artist_hint(artist) else {
        return true;
    };
    let lc = primary.to_lowercase();
    matches!(
        lc.as_str(),
        "various" | "various artists" | "unknown" | "unknown artist" | "群星" | "未知歌手"
    )
}

pub fn is_reusable_studio_album(album: Option<&str>, artist: Option<&str>) -> bool {
    let Some(alb) = album.map(str::trim).filter(|s| !is_unknown_album(s)) else {
        return false;
    };
    if is_generic_artist(artist) {
        return false;
    }
    let lc = alb.to_lowercase();
    const NON_STUDIO: &[&str] = &[
        "various",
        "grammy",
        "now that's",
        "best of",
        "greatest hits",
        "collection",
        "compilation",
        "精选",
        "合集",
        "cover",
        "soundtrack",
        "ost",
        "原声",
        "single",
    ];
    !NON_STUDIO.iter().any(|k| lc.contains(k))
}

pub fn pick_embedded_genre(embedded: &[String], non_pop_only: bool) -> Option<&'static str> {
    embedded
        .iter()
        .flat_map(|raw| split_genre_string(raw))
        .filter_map(|part| fold_to_target_genre(&part))
        .find(|&g| !non_pop_only || !is_pop_family(g))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_subgenres_and_new_upstream_aliases_into_25_targets() {
        assert_eq!(fold_to_target_genre("Mandopop"), Some("mandopop"));
        assert_eq!(fold_to_target_genre("Cantopop"), Some("cantopop"));
        assert_eq!(fold_to_target_genre("Adult Alternative"), Some("indie"));
        assert_eq!(
            fold_to_target_genre("Classical Crossover"),
            Some("classical")
        );
        assert_eq!(fold_to_target_genre("Relaxation"), Some("instrumental"));
        assert_eq!(fold_to_target_genre("Animation"), Some("anime"));
        assert_eq!(fold_to_target_genre("Rap/Hip Hop"), Some("hiphop"));
        assert_eq!(fold_to_target_genre("Post-Rock"), Some("rock"));
        assert_eq!(fold_to_target_genre("Solo Piano"), Some("instrumental"));
        assert_eq!(fold_to_target_genre("City Pop"), Some("pop"));
        assert_eq!(fold_to_target_genre("unknown_tag"), None);
    }

    #[test]
    fn scheme_e_fusion_resolves_qq_and_itunes_conflicts() {
        assert_eq!(
            fuse_qq_and_itunes(Some("mandopop"), Some("folk")).as_deref(),
            Some("folk")
        );
        assert_eq!(
            fuse_qq_and_itunes(Some("pop"), Some("country")).as_deref(),
            Some("country")
        );
        assert_eq!(
            fuse_qq_and_itunes(Some("mandopop"), Some("cantopop")).as_deref(),
            Some("cantopop")
        );
        assert_eq!(
            fuse_qq_and_itunes(Some("pop"), Some("rock")).as_deref(),
            Some("pop")
        );
        assert_eq!(
            fuse_qq_and_itunes(Some("anime"), Some("soundtrack")).as_deref(),
            Some("anime")
        );
    }

    #[test]
    fn minimal_cues_detect_vocaloid_and_avoid_pop_ost_traps() {
        assert!(is_vocaloid_track(
            "ゴーストルール",
            Some("DECO*27 / 初音ミク")
        ));
        assert!(is_vocaloid_track(
            "CH4NGE (feat. 可不)",
            Some("Giga / 可不")
        ));
        assert!(!is_vocaloid_track("七里香", Some("周杰伦")));
        assert!(is_explicit_game_ost(
            "Misty Memory",
            Some("塞壬唱片-MSR"),
            Some("火山旅梦OST")
        ));
        assert!(!is_explicit_game_ost(
            "Best Day Of My Life-《实况足球》游戏插曲",
            Some("American Authors"),
            Some("Best Day of My Life")
        ));
        assert!(is_reusable_studio_album(Some("瓦合"), Some("草东没有派对")));
        assert!(!is_reusable_studio_album(
            Some("[Unknown Album]"),
            Some("草东没有派对")
        ));
        assert!(!is_reusable_studio_album(
            Some("2020 GRAMMY Nominees"),
            Some("Billie Eilish")
        ));
    }
}

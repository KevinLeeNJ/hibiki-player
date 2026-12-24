use std::collections::HashMap;

const NOISE_TAGS: &[&str] = &[
    "seen live",
    "favorite",
    "favorites",
    "favourite",
    "favourites",
    "my favorites",
    "my favourites",
    "albums i own",
    "spotify",
    "awesome",
    "beautiful",
    "good",
    "best",
    "love",
    "loved",
    "cool",
    "chill out",
    "all",
    "music",
    "other",
    "unknown",
    "misc",
    "various",
    "male vocalists",
    "female vocalists",
    "vocalist",
    "singer-songwriter",
    "under 2000 listeners",
    "spotify playlist",
    "check out",
    "recommended",
];

fn source_weight(source: &str) -> f32 {
    match source.trim().to_ascii_lowercase().as_str() {
        "musicbrainz" => 2.2,
        "lastfm" => 1.8,
        "tx" | "qq" => 1.6,
        "wy" | "netease" => 1.5,
        "kg" | "kugou" => 1.2,
        "kw" | "kuwo" => 1.0,
        "mg" | "migu" => 1.0,
        _ => 1.0,
    }
}

const URL_NOISE_MARKERS: &[&str] = &[
    "http://",
    "https://",
    "http;",
    "https;",
    "www.",
    "ftp://",
    ".com",
    ".net",
    ".org",
    ".cn",
    ".gov",
    ".io",
    ".info",
    ".biz",
    ".mp3",
    ".wma",
    ".flac",
    ".wav",
    ".m4a",
    ".aac",
    ".ogg",
    ".ape",
    "uploadfiles",
];

fn looks_like_url_or_path_noise(raw: &str) -> bool {
    let lowered = raw.trim().to_ascii_lowercase();
    if lowered.is_empty() {
        return true;
    }
    if URL_NOISE_MARKERS.iter().any(|m| lowered.contains(m)) || lowered.contains("://") {
        return true;
    }
    if lowered.contains(':') && lowered.chars().filter(char::is_ascii_digit).count() >= 4 {
        return true;
    }
    let dot_digits = lowered
        .split('.')
        .filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
        .count();
    dot_digits >= 3
}

fn canonical_genre_label(compact: &str) -> Option<&'static str> {
    let label = match compact {
        "pop" | "流行" | "流行音乐" | "popmusic" | "adultcontemporary" | "easylistening" => {
            "Pop"
        }
        "mandopop" | "cpop" | "华语流行" | "中文流行" | "国语流行" | "华语" | "国语"
        | "chinesepop" | "台湾流行" | "港台流行" => "Mandopop",
        "cantopop" | "粤语流行" | "粤语" | "香港流行" => "Cantopop",
        "hokkienpop" | "taiwanesepop" | "台语流行" | "闽南语流行" | "闽南语" => {
            "Hokkien Pop"
        }
        "jpop" | "japanesepop" | "日系流行" | "日本流行" | "日语流行" | "日本" => {
            "J-Pop"
        }
        "kpop" | "koreanpop" | "韩语流行" | "韩国流行" => "K-Pop",
        "citypop" | "城市流行" | "シティーポップ" | "シティポップ" => "City Pop",
        "synthpop" | "合成器流行" | "electropop" | "电子流行" => "Synth-Pop",
        "dreampop" | "梦幻流行" => "Dream Pop",
        "artpop" | "艺术流行" => "Art Pop",
        "chamberpop" | "室内流行" => "Chamber Pop",
        "indiepop" | "独立流行" => "Indie Pop",
        "powerpop" | "强力流行" => "Power Pop",
        "bubblegumpop" => "Bubblegum Pop",
        "baroquepop" => "Baroque Pop",
        "rock" | "摇滚" | "摇滚乐" | "rockroll" | "rockandroll" | "rocknroll" | "classicrock" => {
            "Rock"
        }
        "jrock" | "japaneserock" | "日系摇滚" | "日本摇滚" => "J-Rock",
        "crock" | "华语摇滚" | "中国摇滚" => "C-Rock",
        "krock" | "koreanrock" | "韩国摇滚" => "K-Rock",
        "poprock" | "流行摇滚" => "Pop Rock",
        "indierock" | "独立摇滚" => "Indie Rock",
        "alternativerock" | "altrock" | "alternative" | "另类摇滚" | "另类" => "Alternative",
        "postrock" | "后摇" | "后摇滚" => "Post-Rock",
        "postpunk" | "后朋" | "后朋克" => "Post-Punk",
        "mathrock" | "数字摇滚" | "数学摇滚" => "Math Rock",
        "hardrock" | "硬摇滚" => "Hard Rock",
        "softrock" | "软摇滚" => "Soft Rock",
        "progressiverock" | "progrock" | "前卫摇滚" => "Progressive Rock",
        "psychedelicrock" | "psychrock" | "迷幻摇滚" => "Psychedelic Rock",
        "garagerock" | "车库摇滚" => "Garage Rock",
        "bluesrock" | "布鲁斯摇滚" => "Blues Rock",
        "folkrock" | "民谣摇滚" => "Folk Rock",
        "spacedrock" | "spacerock" | "太空摇滚" => "Space Rock",
        "punk" | "punkrock" | "朋克" | "摇滚朋克" => "Punk",
        "poppunk" | "流行朋克" => "Pop Punk",
        "hardcore" | "hardcorepunk" | "硬核" | "硬核朋克" => "Hardcore",
        "emo" | "情绪摇滚" | "emopunk" => "Emo",
        "screamo" => "Screamo",
        "grunge" | "垃圾摇滚" => "Grunge",
        "britpop" | "英伦摇滚" | "英伦流行" => "Britpop",
        "newwave" | "新浪潮" => "New Wave",
        "darkwave" | "暗潮" => "Darkwave",
        "coldwave" | "冷潮" => "Coldwave",
        "shoegaze" | "自赏" | "钉鞋" => "Shoegaze",
        "visualkei" | "视觉系" => "Visual Kei",
        "metal" | "heavymetal" | "金属" | "重金属" => "Metal",
        "altmetal" | "alternativemetal" | "另类金属" => "Alternative Metal",
        "numetal" | "新金属" => "Nu-Metal",
        "thrashmetal" | "激流金属" => "Thrash Metal",
        "deathmetal" | "死亡金属" => "Death Metal",
        "blackmetal" | "黑金属" => "Black Metal",
        "powermetal" | "力量金属" => "Power Metal",
        "symphonicmetal" | "交响金属" => "Symphonic Metal",
        "progressivemetal" | "progmetal" | "前卫金属" => "Progressive Metal",
        "metalcore" | "金属核" => "Metalcore",
        "electronic" | "electronica" | "edm" | "电子" | "电子音乐" | "电音" => "Electronic",
        "house" | "浩室" => "House",
        "deephouse" | "深浩室" => "Deep House",
        "techhouse" | "科技浩室" => "Tech House",
        "progressivehouse" | "渐进浩室" => "Progressive House",
        "tropicalhouse" | "热带浩室" => "Tropical House",
        "techno" | "铁克诺" => "Techno",
        "trance" | "迷幻电子" | "出神" => "Trance",
        "dubstep" | "回响贝斯" => "Dubstep",
        "dnb" | "drumnbass" | "drumandbass" | "鼓打贝斯" => "Drum & Bass",
        "garage" | "ukgarage" | "车库舞曲" => "Garage",
        "futurebass" | "未来贝斯" => "Future Bass",
        "chiptune" | "8bit" | "芯片音乐" => "Chiptune",
        "hardstyle" | "硬派" => "Hardstyle",
        "vaporwave" | "蒸汽波" => "Vaporwave",
        "synthwave" | "retrowave" | "合成器浪潮" => "Synthwave",
        "breakbeat" | "碎拍" => "Breakbeat",
        "triphop" | "神游舞曲" => "Trip-Hop",
        "downtempo" | "缓拍" => "Downtempo",
        "idm" => "IDM",
        "industrial" | "工业" | "工业音乐" => "Industrial",
        "electro" | "电声" => "Electro",
        "dance" | "舞曲" | "dancemusic" => "Dance",
        "club" | "夜店" => "Club",
        "disco" | "迪斯科" => "Disco",
        "nudisco" | "新迪斯科" => "Nu-Disco",
        "hiphop" | "rap" | "说唱" | "嘻哈" | "饶舌" | "crap" | "中文说唱" | "华语说唱" => {
            "Hip-Hop"
        }
        "trap" | "陷阱说唱" | "陷阱音乐" => "Trap",
        "boombap" => "Boom Bap",
        "lofi" | "低保真" | "lofihiphop" => "Lo-Fi",
        "rb" | "rnb" | "rhythmandblues" | "节奏布鲁斯" | "节奏蓝调" => "R&B",
        "contemporaryrb" => "Contemporary R&B",
        "soul" | "灵魂" | "灵魂乐" => "Soul",
        "neosoul" | "新灵魂乐" => "Neo-Soul",
        "funk" | "放克" => "Funk",
        "gospel" | "福音" | "福音音乐" => "Gospel",
        "jazz" | "爵士" | "爵士乐" => "Jazz",
        "acidjazz" | "酸爵士" => "Acid Jazz",
        "smoothjazz" | "柔和爵士" => "Smooth Jazz",
        "bebop" => "Bebop",
        "bossanova" | "巴萨诺瓦" => "Bossa Nova",
        "swing" | "摇摆乐" => "Swing",
        "fusion" | "jazzfusion" | "融合爵士" => "Fusion",
        "blues" | "布鲁斯" | "蓝调" => "Blues",
        "folk" | "民谣" | "城市民谣" | "独立民谣" | "校园民谣" | "当代民谣" | "中国民谣"
        | "indiefolk" => "Folk",
        "acoustic" | "原声" | "不插电" | "木吉他" => "Acoustic",
        "singersongwriter" | "唱作人" | "创作歌手" => "Singer-Songwriter",
        "country" | "乡村" | "乡村音乐" => "Country",
        "bluegrass" | "蓝草" => "Bluegrass",
        "americana" => "Americana",
        "classical" | "古典" | "古典音乐" | "交响" | "交响乐" | "orchestral" | "symphony" => {
            "Classical"
        }
        "baroque" | "巴洛克" => "Baroque",
        "romantic" | "浪漫主义" => "Romantic",
        "opera" | "歌剧" => "Opera",
        "chamber" | "chambermusic" | "室内乐" => "Chamber Music",
        "choral" | "choir" | "合唱" => "Choral",
        "piano" | "钢琴" | "钢琴曲" => "Piano",
        "instrumental" | "轻音乐" | "纯音乐" | "器乐" | "纯器乐" => "Instrumental",
        "ambient" | "环境音乐" | "氛围" | "氛围音乐" => "Ambient",
        "newage" | "新世纪" | "新世纪音乐" => "New Age",
        "minimal" | "minimalism" | "极简主义" => "Minimalism",
        "soundtrack" | "ost" | "影视原声" | "电影原声" | "原声带" | "原声音乐" | "游戏原声"
        | "bgm" | "score" | "filmscore" | "tvsoundtrack" => "Soundtrack",
        "anime" | "acg" | "动漫" | "二次元" | "动画" | "anison" | "anisong" => "Anime",
        "game" | "gamemusic" | "vgm" | "videogame" | "游戏音乐" | "游戏" => "Game",
        "vocaloid" | "术力口" | "v家" | "ボカロ" | "synthv" | "synthesizerv" | "utau" => {
            "Vocaloid"
        }
        "doujin" | "同人" | "同人音乐" => "Doujin",
        "touhou" | "东方" | "东方project" => "Touhou",
        "utaite" | "唱见" | "翻唱" | "歌い手" => "Utaite",
        "indie" | "独立" | "独立音乐" => "Indie",
        "reggae" | "雷鬼" => "Reggae",
        "ska" | "斯卡" => "Ska",
        "dub" => "Dub",
        "latin" | "拉丁" | "拉丁音乐" => "Latin",
        "salsa" | "萨尔萨" => "Salsa",
        "samba" | "桑巴" => "Samba",
        "tango" | "探戈" => "Tango",
        "flamenco" | "弗拉门戈" => "Flamenco",
        "ballad" | "抒情" | "抒情歌曲" | "慢歌" => "Ballad",
        "guofeng" | "古风" | "中国风" | "国风" | "新国风" | "仙侠" | "武侠" => {
            "Guofeng"
        }
        "chinesetraditional" | "民乐" | "民族" | "民族音乐" | "传统音乐" | "国乐" | "戏曲" => {
            "Traditional"
        }
        "world" | "worldmusic" | "世界音乐" => "World",
        "celtic" | "凯尔特" => "Celtic",
        "experimental" | "实验" | "实验音乐" => "Experimental",
        "avantgarde" | "先锋" => "Avant-Garde",
        "noise" | "噪音" => "Noise",
        "holiday" | "christmas" | "节日" | "圣诞" => "Holiday",
        "children" | "kids" | "儿歌" | "儿童" | "儿童音乐" => "Children",
        "musical" | "音乐剧" | "百老汇" => "Musical",
        "comedy" | "喜剧" => "Comedy",
        "remix" | "混音" => "Remix",
        "mashup" => "Mashup",
        "healing" | "治愈" | "疗愈" => "Healing",
        "chill" | "chillout" | "放松" | "舒缓" => "Chill",
        _ => return None,
    };
    Some(label)
}

/// Maps known CJK/English genre aliases to a single canonical display label.
/// Strictly allowlisted: returns `None` for unknown, noisy, URL, decade-only, or malformed tags.
pub fn normalize_genre(raw: &str) -> Option<String> {
    if looks_like_url_or_path_noise(raw) {
        return None;
    }
    let trimmed = raw
        .trim()
        .trim_matches(|c: char| matches!(c, '#' | '[' | ']' | '(' | ')' | ',' | ';' | '/'));
    if trimmed.is_empty() || trimmed.chars().count() > 32 {
        return None;
    }
    let lowered = trimmed.to_ascii_lowercase().replace(['_', '／'], " ");
    let compact: String = lowered
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-' && *c != '&')
        .collect();
    if compact.is_empty() || compact.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if is_decade_tag(&lowered) || NOISE_TAGS.contains(&lowered.as_str()) {
        return None;
    }
    canonical_genre_label(&compact).map(String::from)
}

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

/// Splits raw platform genre strings (which may be comma/slash delimited) into clean tags.
/// Drops URL/path garbage before splitting so URL segments never become fake genres.
pub fn split_genre_string(raw: &str) -> Vec<String> {
    if looks_like_url_or_path_noise(raw) {
        return Vec::new();
    }
    raw.split([',', '，', '/', '、', ';', '；', '|'])
        .map(str::trim)
        .filter(|s| !s.is_empty() && !looks_like_url_or_path_noise(s))
        .map(String::from)
        .collect()
}

/// Aggregates genres from multiple sources using weighted voting and alias normalization.
/// Earlier items from a given source receive slightly higher rank weight.
pub fn aggregate_genres(batches: &[(String, Vec<String>)], max_out: usize) -> Vec<String> {
    let mut scores: HashMap<String, (f32, usize)> = HashMap::new();
    let mut source_seen: HashMap<String, Vec<String>> = HashMap::new();

    for (source, list) in batches {
        let base_w = source_weight(source);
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
            // Reward multi-source consensus distinctly above single-source weight.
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
        assert_eq!(normalize_genre("流行"), Some("Pop".into()));
        assert_eq!(normalize_genre("J-Pop"), Some("J-Pop".into()));
        assert_eq!(normalize_genre("日语流行"), Some("J-Pop".into()));
        assert_eq!(normalize_genre("华语流行"), Some("Mandopop".into()));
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
        assert_eq!(result[0], "Rock");
        assert!(!result.iter().any(|g| g.to_lowercase().contains("seen")));
        assert!(result.len() <= 3);
    }
}

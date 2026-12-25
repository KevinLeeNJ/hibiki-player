import type { Song } from '/@/shared/types/domain-types';

import { getCachedSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';

export type MetadataVector = Map<string, number>;

const GENRE_ALIASES: Record<string, string> = {
    acg: 'anime',
    alternativerock: 'alternative',
    altrock: 'alternative',
    bgm: 'soundtrack',
    cantopop: 'cantopop',
    citypop: 'citypop',
    cpop: 'mandopop',
    edm: 'electronic',
    electronica: 'electronic',
    heavymetal: 'metal',
    hiphop: 'hiphop',
    indierock: 'indierock',
    jpop: 'jpop',
    jrock: 'jrock',
    kpop: 'kpop',
    mandopop: 'mandopop',
    ost: 'soundtrack',
    pop: 'pop',
    popmusic: 'pop',
    punkrock: 'punk',
    rap: 'hiphop',
    rnb: 'rnb',
    rock: 'rock',
    rockandroll: 'rock',
    rocknroll: 'rock',
    vocaloid: 'vocaloid',
    中国风: 'guofeng',
    二次元: 'anime',
    交响: 'classical',
    交响乐: 'classical',
    动漫: 'anime',
    华语: 'mandopop',
    华语流行: 'mandopop',
    古典: 'classical',
    古典音乐: 'classical',
    古风: 'guofeng',
    另类: 'alternative',
    另类摇滚: 'alternative',
    后摇: 'postrock',
    嘻哈: 'hiphop',
    国语: 'mandopop',
    国语流行: 'mandopop',
    国风: 'guofeng',
    城市流行: 'citypop',
    乡村: 'country',
    影视原声: 'soundtrack',
    拉丁: 'latin',
    摇滚: 'rock',
    摇滚乐: 'rock',
    放克: 'funk',
    日式流行: 'jpop',
    日本流行: 'jpop',
    日语: 'jpop',
    日语流行: 'jpop',
    朋克: 'punk',
    民谣: 'folk',
    流行: 'pop',
    流行音乐: 'pop',
    灵魂乐: 'soul',
    爵士: 'jazz',
    爵士乐: 'jazz',
    独立: 'indie',
    独立音乐: 'indie',
    电子: 'electronic',
    电子音乐: 'electronic',
    电影原声: 'soundtrack',
    电音: 'electronic',
    粤语: 'cantopop',
    粤语流行: 'cantopop',
    纯音乐: 'instrumental',
    节奏布鲁斯: 'rnb',
    蓝调: 'blues',
    说唱: 'hiphop',
    轻音乐: 'instrumental',
    金属: 'metal',
    雷鬼: 'reggae',
    韩语: 'kpop',
    韩语流行: 'kpop',
};

export function canonicalGenreKey(value: string): string {
    const compact = value
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .replaceAll(/[\s\-_&／/]+/g, '');
    return GENRE_ALIASES[compact] ?? compact;
}

export function eraProximity(a?: null | number, b?: null | number): number {
    if (!a || !b || a <= 0 || b <= 0) return 0;
    return Math.exp(-Math.abs(a - b) / 8);
}

export function extractMetadataVector(song: Song): MetadataVector {
    const vector: MetadataVector = new Map();
    const add = (kind: string, value: string, weight: number) => {
        if (typeof value !== 'string') return;
        const key =
            kind === 'genre' || kind === 'style'
                ? canonicalGenreKey(value)
                : value.normalize('NFKC').trim().toLowerCase();
        if (!key) return;
        const fullKey = `${kind}:${key}`;
        if (weight > (vector.get(fullKey) ?? 0)) vector.set(fullKey, weight);
    };
    const genres = song.genres && song.genres.length > 0 ? song.genres : getCachedSongGenres(song);
    for (const genre of genres) add('genre', genre.name, 0.36);
    for (const [tag, values] of Object.entries(song.tags ?? {})) {
        if (Array.isArray(values) && /^(mood|style|genre|language)$/i.test(tag)) {
            const kind = tag.toLowerCase();
            const weight = kind === 'genre' ? 0.36 : kind === 'language' ? 0.22 : 0.3;
            for (const value of values) add(kind, value, weight);
        }
    }
    for (const artist of [...(song.artists ?? []), ...(song.albumArtists ?? [])]) {
        if (meaningfulArtist(artist.name)) add('artist', artist.name, 0.28);
    }
    if (!song.artists?.length && meaningfulArtist(song.artistName)) {
        add('artist', song.artistName, 0.28);
    }
    if (song.albumId) add('album', song.albumId, 0.16);
    return vector;
}

export function meaningfulArtist(name?: string): boolean {
    return Boolean(
        name &&
        !/^(various artists?|v\.?a\.?|unknown( artist)?|群星|未知艺术家|未知歌手)$/i.test(
            name.trim(),
        ),
    );
}

export function metadataOverlap(seed: MetadataVector, candidate: MetadataVector): number {
    let score = 0;
    for (const [key, value] of seed) {
        if (candidate.has(key)) score += value;
    }
    return Math.min(1, score);
}

export function songRichness(song: Song): number {
    const genreCount = song.genres?.length || getCachedSongGenres(song).length;
    return (
        (song.artists?.length ?? 0) +
        (song.albumArtists?.length ?? 0) +
        genreCount +
        Object.keys(song.tags ?? {}).length +
        Number(Boolean(song.bpm)) +
        Number(Boolean(song.albumId)) +
        Number(Boolean(song.artistName)) +
        Number(Boolean(song.size)) +
        Number(Boolean(song.userFavorite)) +
        Number(Boolean(song.playCount))
    );
}

export function uniqueCandidates(seed: Song, candidates: Song[]): Map<string, Song> {
    const seen = new Map<string, Song>();
    for (const song of candidates) {
        if (!song.id || song.id === seed.id || song.missing || song._serverId !== seed._serverId) {
            continue;
        }
        const previous = seen.get(song.id);
        if (!previous || songRichness(song) > songRichness(previous)) seen.set(song.id, song);
    }
    return seen;
}

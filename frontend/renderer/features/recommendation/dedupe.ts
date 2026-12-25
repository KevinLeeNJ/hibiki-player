import type { Song } from '/@/shared/types/domain-types';

import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';

const BRACKET_SEGMENT_RE = /\(([^()]*)\)|\[([^\]]*)\]|【([^【】]*)】/g;
const VERSION_TAG_RE =
    /\b(?:live|remaster(?:ed)?|feat\.?|ft\.?|featuring|explicit|clean|acoustic|unplugged|ver\.?|version|radio\s*edit|edit|remix|mix|instrumental|inst\.?|demo|deluxe|bonus|mono|stereo|single|album\s*ver\.?|original|tv\s*size|short\s*ver\.?|full\s*ver\.?|extended|orchestral|piano\s*ver\.?|cover|official|mv|pv|audio|video|hd|hq|lossless|(?:19|20)\d{2})\b|(?:现场|現場|演唱会|演唱會|伴奏|纯音乐|純音樂|翻唱|录音室|錄音室|官方|完整版|精简版|混音)/i;
const TRAILING_DASH_SUFFIX_RE =
    /\s*[-–—]\s*(?:live|remaster(?:ed)?|acoustic|unplugged|instrumental|inst\.?|radio\s*edit|remix|feat\.?|ft\.?|featuring|explicit|clean|demo|deluxe|bonus|mono|stereo|(?:19|20)\d{2}\s*remaster|.*?\b(?:ver\.?|version)\b|现场|現場|伴奏|纯音乐|純音樂|翻唱).*$/i;
const TRAILING_FEAT_RE = /\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i;
const PRIMARY_ARTIST_SPLIT_RE = /(?:\s+(?:feat\.?|ft\.?|featuring|with)\b|[/,&、;·×])/i;
const NON_ALNUM_RE = /[^\p{L}\p{N}]+/gu;

export type SongDedupeInput =
    | {
          artistName?: null | string;
          artists?: Array<{ name?: null | string }> | null;
          name?: null | string;
      }
    | {
          artists?: Array<string | { name?: null | string }> | null;
          title?: null | string;
      };

export function dedupeSongsCrossPlatform(
    songs: Song[],
    options?: {
        excludeIds?: Iterable<string>;
        excludeKeys?: Iterable<string>;
    },
): Song[] {
    const excludedIds = new Set(options?.excludeIds);
    const excludedKeys = new Set<string>();
    if (options?.excludeKeys) {
        for (const key of options.excludeKeys) {
            if (key) excludedKeys.add(key);
        }
    }

    const result: Song[] = [];
    const seenIds = new Set<string>();
    const keyToIndex = new Map<string, number>();

    for (const song of songs) {
        if (!song?.id || excludedIds.has(song.id) || seenIds.has(song.id)) continue;

        const key = strictSongDedupeKey(song);
        if (key && excludedKeys.has(key)) continue;

        if (key && keyToIndex.has(key)) {
            const existingIdx = keyToIndex.get(key)!;
            const existing = result[existingIdx];
            if (isOnlineSong(existing) && !isOnlineSong(song)) {
                result[existingIdx] = song;
                seenIds.add(song.id);
            }
            continue;
        }

        seenIds.add(song.id);
        if (key) keyToIndex.set(key, result.length);
        result.push(song);
    }

    return result;
}

export function normalizeArtistName(artist?: null | string): string {
    if (!artist) return '';
    const normalized = artist.normalize('NFKC').toLowerCase().trim();
    if (!normalized) return '';
    const primary = normalized.split(PRIMARY_ARTIST_SPLIT_RE)[0]?.trim() ?? '';
    return primary.replaceAll(NON_ALNUM_RE, '');
}

export function normalizeTrackTitle(title?: null | string): string {
    if (!title) return '';
    const normalized = title.normalize('NFKC').toLowerCase().trim();
    if (!normalized) return '';

    let cleaned = normalized;
    let prev = '';
    while (cleaned !== prev) {
        prev = cleaned;
        cleaned = cleaned
            .replace(BRACKET_SEGMENT_RE, (match, g1, g2, g3) => {
                const inner = (g1 ?? g2 ?? g3 ?? '').trim();
                return VERSION_TAG_RE.test(inner) ? ' ' : match;
            })
            .replace(TRAILING_DASH_SUFFIX_RE, '')
            .replace(TRAILING_FEAT_RE, '')
            .trim();
    }

    const compact = cleaned.replaceAll(NON_ALNUM_RE, '');
    return compact || normalized.replaceAll(NON_ALNUM_RE, '');
}

export function strictSongDedupeKey(song?: null | SongDedupeInput): string {
    if (!song) return '';
    const rawTitle =
        'name' in song && song.name != null ? song.name : 'title' in song ? song.title : '';
    const normTitle = normalizeTrackTitle(rawTitle);
    if (!normTitle) return '';

    let rawArtist: null | string | undefined;
    if ('artistName' in song && song.artistName) {
        rawArtist = song.artistName;
    } else if (Array.isArray(song.artists) && song.artists.length > 0) {
        const first = song.artists[0];
        rawArtist = typeof first === 'string' ? first : first?.name;
    }

    const normArtist = normalizeArtistName(rawArtist);
    return `${normTitle}::${normArtist}`;
}

import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { Song } from '/@/shared/types/domain-types';

const { SONG } = FILTER_KEYS;
const facets = {
    albumArtists: { ids: SONG.ALBUM_ARTIST_IDS, match: SONG.ALBUM_ARTIST_IDS_MODE },
    artists: { ids: SONG.ARTIST_IDS, match: SONG.ARTIST_IDS_MODE },
    genres: { ids: SONG.GENRE_ID, match: SONG.GENRE_ID_MODE },
};

export type SongFacet = keyof typeof facets;
type Query = Record<string, unknown>;

export function applyClientSideSongFilters(songs: Song[], query: Query): Song[] {
    let result = songs;
    const favorite = query[SONG.FAVORITE];
    if (typeof favorite === 'boolean')
        result = result.filter((song) => song.userFavorite === favorite);

    const hasRating = query[SONG.HAS_RATING];
    if (hasRating === true) result = result.filter((song) => (song.userRating ?? 0) > 0);
    if (hasRating === false) result = result.filter((song) => (song.userRating ?? 0) === 0);

    for (const key of Object.keys(facets) as SongFacet[]) {
        const { ids, match } = facets[key];
        const selected = query[ids] as string[] | undefined;
        if (!selected?.length) continue;
        if ((query[match] ?? 'and') === 'and') {
            result = result.filter((song) =>
                selected.every((id) => song[key]?.some((item) => item.id === id)),
            );
        } else {
            const set = new Set(selected);
            result = result.filter((song) =>
                song[key]?.some((item) => item.id && set.has(item.id)),
            );
        }
    }

    const min = query[SONG.MIN_YEAR] as number | undefined;
    const max = query[SONG.MAX_YEAR] as number | undefined;
    if (min != null)
        result = result.filter((song) => song.releaseYear != null && song.releaseYear >= min);
    if (max != null)
        result = result.filter((song) => song.releaseYear != null && song.releaseYear <= max);
    return result;
}

export function songFilterOptions(
    songs: Song[],
    filtered: Song[],
    query: Query,
    key: SongFacet,
    mode: 'multi' | 'single',
) {
    const { ids, match } = facets[key];
    // Only an AND selection limits additional choices to the current result.
    const source =
        mode === 'multi' && (query[match] ?? 'and') === 'and'
            ? filtered
            : applyClientSideSongFilters(songs, { ...query, [ids]: undefined });
    const options = new Map<
        string,
        { imageUrl: null | string; label: string; songCount: number; value: string }
    >();
    for (const song of source) {
        for (const item of song[key] ?? []) {
            if (!item.id) continue;
            const entry = options.get(item.id);
            if (entry) entry.songCount += 1;
            else
                options.set(item.id, {
                    imageUrl: item.imageUrl,
                    label: item.name,
                    songCount: 1,
                    value: item.id,
                });
        }
    }
    return Array.from(options.values()).sort((a, b) => a.label.localeCompare(b.label));
}

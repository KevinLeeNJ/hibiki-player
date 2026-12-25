import { getTrackClassification } from '/@/renderer/features/recommendation/classification-store';
import { useGenreLabel } from '/@/renderer/hooks/use-genre-label';
import { Genre, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

export interface BatchGenreEnrichmentOptions {
    concurrency?: number;
    enabledPlatforms: string[];
    lastfmApiKey?: string;
    signal?: AbortSignal;
}

export type SongGenreLookupTarget = Pick<
    Song,
    | '_serverId'
    | '_serverType'
    | 'album'
    | 'artistName'
    | 'artists'
    | 'duration'
    | 'genres'
    | 'id'
    | 'name'
>;

const EMPTY_GENRES: Genre[] = [];

/**
 * Genres are sourced from `track_classifications` (online multi-source recognition,
 * embedded tag fallback, or user manual override).
 */
export function clearSongGenreCache(): void {
    return undefined;
}

export function getCachedSongGenres(song?: null | SongGenreLookupTarget): Genre[] {
    if (!song?._serverId || !song?.id) {
        return EMPTY_GENRES;
    }
    const cls = getTrackClassification(song._serverId, song.id);
    if (!cls?.primaryGenre) {
        return EMPTY_GENRES;
    }
    return [
        {
            _itemType: LibraryItem.GENRE,
            _serverId: song._serverId,
            _serverType: song._serverType ?? ServerType.LOCAL,
            albumCount: null,
            id: cls.primaryGenre,
            imageId: null,
            imageUrl: null,
            name: cls.primaryGenre,
            songCount: null,
        },
    ];
}

export function hydrateCachedGenres(): Promise<void> {
    return Promise.resolve();
}

export function isLocalGenreBackfilled(): boolean {
    return true;
}

export function isLocalSongEligibleForGenreBackfill(): boolean {
    return false;
}

export function markLocalGenreBackfilled(): void {
    return undefined;
}

export function scheduleBatchSongGenreEnrichment(): Promise<void> {
    return Promise.resolve();
}

export function setCachedSongGenres(): void {
    return undefined;
}

export function unmarkLocalGenreBackfilled(): void {
    return undefined;
}

export function useSongGenres(song?: null | SongGenreLookupTarget): Genre[] {
    const formatGenre = useGenreLabel();
    const list = getCachedSongGenres(song);
    if (list.length === 0) {
        return EMPTY_GENRES;
    }
    return list.map((g) => ({ ...g, name: formatGenre(g.id) }));
}

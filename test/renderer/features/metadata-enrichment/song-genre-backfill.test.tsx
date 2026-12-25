import { beforeEach, describe, expect, it } from 'vitest';

import {
    clearSongGenreCache,
    getCachedSongGenres,
    hydrateCachedGenres,
    isLocalSongEligibleForGenreBackfill,
    scheduleBatchSongGenreEnrichment,
    setCachedSongGenres,
} from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import {
    clearClassificationsForTest,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

function makeSong(id: string): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'local-lib-1',
        _serverType: ServerType.LOCAL,
        album: 'Album',
        artistName: 'Artist',
        artists: [],
        duration: 180_000,
        genres: [],
        id,
        imageId: null,
        imageUrl: null,
        name: `Track ${id}`,
    } as unknown as Song;
}

describe('song-genre-cache (legacy online scraping disabled)', () => {
    beforeEach(() => {
        clearSongGenreCache();
        clearClassificationsForTest();
    });

    it('disables online genre hydration, enrichment, and local backfill', async () => {
        const song = makeSong('s1');
        expect(isLocalSongEligibleForGenreBackfill()).toBe(false);
        await expect(hydrateCachedGenres()).resolves.toBeUndefined();
        await expect(scheduleBatchSongGenreEnrichment()).resolves.toBeUndefined();
        setCachedSongGenres();
        expect(getCachedSongGenres(song)).toEqual([]);
    });

    it('reads genres exclusively from classification-store when populated', () => {
        const song = makeSong('s2');
        setManualClassificationsOptimistic('local-lib-1', ['s2'], 'j_pop');
        expect(getCachedSongGenres(song).map((g) => g.id)).toEqual(['j_pop']);
    });
});

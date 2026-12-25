import { beforeEach, describe, expect, it } from 'vitest';

import { getCachedSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import {
    clearClassificationsForTest,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

describe('Auto-DJ classification-backed genre lookup', () => {
    beforeEach(() => {
        clearClassificationsForTest();
    });

    it('returns empty genres for unanalyzed songs and canonical IDs for classified songs', () => {
        const song = {
            _itemType: LibraryItem.SONG,
            _serverId: 'srv-1',
            _serverType: ServerType.NAVIDROME,
            album: 'Album',
            artistName: 'Artist',
            artists: [],
            duration: 200_000,
            genres: [{ id: 'raw', name: 'Raw Server Tag' }],
            id: 't1',
            name: 'Track 1',
        } as unknown as Song;

        expect(getCachedSongGenres(song)).toEqual([]);

        setManualClassificationsOptimistic('srv-1', ['t1'], 'post_rock');
        expect(getCachedSongGenres(song).map((g) => g.id)).toEqual(['post_rock']);
    });
});

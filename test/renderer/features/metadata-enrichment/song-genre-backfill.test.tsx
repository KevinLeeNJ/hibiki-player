import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCachedSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import {
    clearClassificationsForTest,
    refreshLibraryClassifications,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { ServerType } from '/@/shared/types/domain-types';

const getClassifications = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ hostBridge: { recommendation: { getClassifications } } }),
}));

describe('song genre lookup', () => {
    const song = { _serverId: 'a', _serverType: ServerType.LOCAL, id: 'same' };
    beforeEach(clearClassificationsForTest);

    it('isolates libraries during refresh and reads subsequent manual overrides', async () => {
        getClassifications.mockResolvedValueOnce({
            items: [{ primaryGenre: 'j_pop', trackId: song.id }],
        });
        setManualClassificationsOptimistic('b', [song.id], 'rock');
        const pending = refreshLibraryClassifications('a');
        expect(getCachedSongGenres(song)).toEqual([]);
        await pending;
        expect(getCachedSongGenres(song)).toMatchObject([{ id: 'j_pop', name: 'j_pop' }]);
        setManualClassificationsOptimistic('a', [song.id], 'jazz');
        expect(getCachedSongGenres(song)).toMatchObject([{ id: 'jazz' }]);
        expect(getCachedSongGenres({ ...song, _serverId: 'b' })).toMatchObject([{ id: 'rock' }]);
        expect(getCachedSongGenres({ ...song, _serverId: '' })).toEqual([]);
        expect(getCachedSongGenres({ ...song, id: '' })).toEqual([]);
    });
});

import { describe, expect, it, vi } from 'vitest';

import { favoriteSongs, topSongs } from '/@/renderer/api/subsonic/artist-songs';
import { SongListSort } from '/@/shared/types/domain-types';

const community = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/api/subsonic/subsonic-api', () => ({
    ssApiClient: () => ({ getTopSongsList: community }),
}));
vi.mock('/@/shared/api/subsonic/subsonic-normalize', () => ({
    ssNormalize: { song: (song: unknown) => song },
}));

const apiClientProps = { server: null, serverId: 's' };
const query = { artist: 'Artist', artistId: 'a', limit: 5 };
const songs = [
    { id: 'a', playCount: 0, userFavorite: true, userRating: 3 },
    { id: 'b', playCount: 7, userFavorite: false, userRating: 4 },
    { id: 'c', playCount: 10, userFavorite: true, userRating: 2 },
];
describe('artist songs', () => {
    it.each([
        ['favorite', SongListSort.FAVORITED, ['a', 'c']],
        ['rating', SongListSort.RATING, ['b', 'a']],
        ['personal', SongListSort.PLAY_COUNT, ['c', 'b']],
    ] as const)(
        'filters and orders the %s view without changing the server total',
        async (type, sortBy, ids) => {
            const list = vi.fn().mockResolvedValue({ items: songs, totalRecordCount: 25 });
            const result =
                type === 'personal'
                    ? await topSongs({ apiClientProps, query: { ...query, type } }, list)
                    : await favoriteSongs({ apiClientProps, query: { ...query, type } }, list);
            expect(result.items.map((song) => song.id)).toEqual(ids);
            expect(result.totalRecordCount).toBe(25);
            expect(list.mock.calls[0][0].query).toMatchObject({
                artistIds: ['a'],
                sortBy,
                startIndex: 0,
            });
        },
    );
    it.each([true, false])(
        'uses the supported community query by ID (%s) or name',
        async (byId) => {
            community.mockResolvedValue({ body: { topSongs: { song: songs } }, status: 200 });
            const result = await topSongs({ apiClientProps, query }, vi.fn(), byId);
            expect(result.items).toEqual(songs);
            expect(community).toHaveBeenLastCalledWith({
                query: byId ? { count: 5, id: 'a' } : { artist: 'Artist', count: 5 },
            });
        },
    );
});

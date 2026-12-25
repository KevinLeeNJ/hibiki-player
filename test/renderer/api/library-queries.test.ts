import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { queryKeys } from '/@/renderer/api/query-keys';
import { listCountOptions } from '/@/renderer/api/utils-list-count';
import { ServerType } from '/@/shared/types/domain-types';

const getServerById = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/store', () => ({ getServerById }));

function setup(type: ServerType, random = false) {
    getServerById.mockReturnValue({ type });
    const client = new QueryClient();
    const list = vi.fn().mockResolvedValue({ items: ['track'], totalRecordCount: 53 });
    const count = vi.fn().mockResolvedValue(11);
    const serverId = 'server';
    const query = { limit: 16, sortBy: random ? 'random' : 'name' };
    const key = queryKeys.songs.list(serverId, { ...query, startIndex: 0 });
    const source = {
        count,
        list,
        listKey: queryKeys.songs.list,
        queryKey: queryKeys.songs.count(serverId, query),
    };
    const fetchCount = (direct = true) =>
        client.fetchQuery(
            listCountOptions({ query, serverId }, { ...source, count: direct ? count : undefined }),
        );
    return { client, count, fetchCount, key, list };
}

describe('library query cache', () => {
    it('separates the artist, filters and pagination including page zero', () => {
        expect(
            queryKeys.albums.list('s', { limit: 8, sortBy: 'name', startIndex: 0 }, 'artist'),
        ).toEqual([
            's',
            'albums',
            'list',
            'artist',
            { sortBy: 'name' },
            { limit: 8, startIndex: 0 },
        ]);
        expect(queryKeys.albums.list('s')).toEqual(['s', 'albums', 'list']);
        expect(queryKeys.playlists.detail('s', 'p')).toEqual(['s', 'playlists', 'p', 'detail']);
    });
    it.each([ServerType.JELLYFIN, ServerType.NAVIDROME, ServerType.LOCAL])(
        'reuses the first page on %s',
        async (type) => {
            const { client, count, fetchCount, key, list } = setup(type);
            expect(await fetchCount()).toBe(53);
            expect(client.getQueryData(key)).toEqual({ items: ['track'], totalRecordCount: 53 });
            client.removeQueries({ queryKey: queryKeys.songs.count('server') });
            expect(await fetchCount()).toBe(53);
            expect(list).toHaveBeenCalledTimes(1);
            expect(count).not.toHaveBeenCalled();
        },
    );
    it('keeps random pages out of the cache', async () => {
        const { client, fetchCount, key } = setup(ServerType.NAVIDROME, true);
        await fetchCount();
        expect(client.getQueryData(key)).toBeUndefined();
    });
    it('uses direct Subsonic counts or a single item on endpoints without counts', async () => {
        const direct = setup(ServerType.SUBSONIC);
        expect(await direct.fetchCount()).toBe(11);
        expect(direct.list).not.toHaveBeenCalled();
        const fallback = setup(ServerType.SUBSONIC);
        expect(await fallback.fetchCount(false)).toBe(53);
        expect(fallback.list.mock.calls[0][0].query).toEqual({
            limit: 1,
            sortBy: 'name',
            startIndex: 0,
        });
    });
});

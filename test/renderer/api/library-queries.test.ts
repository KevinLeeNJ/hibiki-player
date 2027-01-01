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
    it('refreshes a cached empty first page after a library scan invalidates it', async () => {
        const { client, fetchCount, key, list } = setup(ServerType.LOCAL);
        list.mockResolvedValueOnce({ items: [], totalRecordCount: 0 });
        expect(await fetchCount()).toBe(0);
        await client.invalidateQueries({ queryKey: queryKeys.songs.root('server') });
        expect(await fetchCount()).toBe(53);
        expect(client.getQueryData(key)).toEqual({ items: ['track'], totalRecordCount: 53 });
        expect(list).toHaveBeenCalledTimes(2);
    });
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

const controller = vi.hoisted(() => ({
    getAlbumList: vi.fn(),
    getArtistRadio: vi.fn(),
    getGenreList: vi.fn(),
}));
vi.mock('/@/renderer/api', () => ({ api: { controller } }));
vi.mock('/@/renderer/api/controller', () => ({ controller }));

it('keeps the artist partition and forwards options and the abort signal', async () => {
    const { albumQueries } = await import('/@/renderer/features/albums/api/album-api');
    const { AlbumListSort, SortOrder } = await import('/@/shared/types/domain-types');
    const query = {
        artistIds: ['solo'],
        sortBy: AlbumListSort.NAME,
        sortOrder: SortOrder.ASC,
        startIndex: 0,
    };
    const options = albumQueries.list({
        options: { gcTime: 0, staleTime: 17 },
        query,
        serverId: 'a',
    });
    expect(options.queryKey).toEqual(queryKeys.albums.list('a', query, 'solo'));
    expect(options).toMatchObject({ gcTime: 0, staleTime: 17 });
    controller.getAlbumList.mockResolvedValue({ items: [] });
    await new QueryClient().fetchQuery(options);
    expect(controller.getAlbumList).toHaveBeenCalledExactlyOnceWith({
        apiClientProps: { serverId: 'a', signal: expect.any(AbortSignal) },
        query,
    });
});
it('retains genre cache defaults and radio count overrides including zero', async () => {
    const { genresQueries } = await import('/@/renderer/features/genres/api/genres-api');
    const { songsQueries } = await import('/@/renderer/features/songs/api/songs-api');
    const { GenreListSort, SortOrder } = await import('/@/shared/types/domain-types');
    const query = { sortBy: GenreListSort.NAME, sortOrder: SortOrder.ASC, startIndex: 0 };
    expect(genresQueries.list({ query, serverId: 'a' })).toMatchObject({
        gcTime: 3600000,
        staleTime: 3600000,
    });
    controller.getArtistRadio.mockResolvedValue([]);
    for (const count of [undefined, 0])
        await new QueryClient().fetchQuery(
            songsQueries.artistRadio({ query: { artistId: 'a', count }, serverId: 'b' }),
        );
    expect(controller.getArtistRadio.mock.calls.map(([{ query }]) => query.count)).toEqual([20, 0]);
});

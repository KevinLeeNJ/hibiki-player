// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

import {
    fetchSongsByItemType,
    getAlbumSongsById,
    playlistTrackIds,
} from '/@/renderer/features/player/utils';
import { LibraryItem, SongListSort, SortOrder } from '/@/shared/types/domain-types';

const controller = vi.hoisted(() => ({
    getFolder: vi.fn(),
    getPlaylistSongList: vi.fn(),
    getSongList: vi.fn(),
}));
vi.mock('/@/renderer/api', () => ({ api: { controller } }));
vi.mock('/@/renderer/api/controller', () => ({ controller }));
vi.mock('/@/renderer/utils/logger', () => ({ logger: {} }));
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const args = { id: ['a', 'b'], queryClient, serverId: 'one' };
const page = (id: string) => ({ items: [{ id }], startIndex: 0, totalRecordCount: 1 });
afterEach(() => {
    queryClient.clear();
    vi.resetAllMocks();
});
it('caches expanded albums for one minute and passes overrides and cancellation', async () => {
    controller.getSongList.mockResolvedValue(page('a'));
    const query = {
        imageSize: 77,
        sortBy: SongListSort.NAME,
        sortOrder: SortOrder.DESC,
        startIndex: 0,
    };
    await getAlbumSongsById({ ...args, query });
    await getAlbumSongsById({ ...args, query });
    expect(controller.getSongList).toHaveBeenCalledExactlyOnceWith({
        apiClientProps: { serverId: 'one', signal: expect.any(AbortSignal) },
        query: { albumIds: args.id, ...query },
    });
    expect(queryClient.getQueryCache().getAll()[0].options.gcTime).toBe(60000);
});
it('uses distinct album artist and track artist filters', async () => {
    controller.getSongList.mockResolvedValue(page('a'));
    await playlistTrackIds(args, { artistId: ['a'] }, LibraryItem.ALBUM_ARTIST);
    await playlistTrackIds(args, { artistId: ['a'] });
    expect(controller.getSongList.mock.calls.map(([{ query }]) => query)).toMatchObject([
        { albumArtistIds: ['a'], sortBy: SongListSort.ALBUM_ARTIST },
        { artistIds: ['a'], sortBy: SongListSort.ALBUM },
    ]);
});
it('expands genres in order and stops on error', async () => {
    controller.getSongList.mockResolvedValueOnce(page('x')).mockResolvedValueOnce(page('y'));
    const result = await fetchSongsByItemType(args, LibraryItem.GENRE, args.id);
    expect(result).toEqual([{ id: 'x' }, { id: 'y' }]);
    expect(controller.getSongList.mock.calls.map(([{ query }]) => query.genreIds)).toEqual([
        ['a'],
        ['b'],
    ]);
    controller.getSongList.mockRejectedValueOnce(new Error('offline'));
    await expect(fetchSongsByItemType(args, LibraryItem.GENRE, ['c', 'd'])).rejects.toThrow(
        'offline',
    );
    expect(controller.getSongList).toHaveBeenCalledTimes(3);
});
it('visits folders depth first', async () => {
    controller.getFolder.mockImplementation(({ query: { id } }) => ({
        children: { folders: id === 'a' ? [{ id: 'nested' }] : [], songs: [{ id }] },
    }));
    expect(await fetchSongsByItemType(args, LibraryItem.FOLDER, args.id)).toEqual([
        { id: 'a' },
        { id: 'nested' },
        { id: 'b' },
    ]);
});
it('preserves playlist and individual track order including repeats', async () => {
    controller.getPlaylistSongList.mockImplementation(({ query: { id } }) => page(id));
    expect(await playlistTrackIds(args, { playlistId: ['b', 'a'], songId: ['a', 'a'] })).toEqual([
        'b',
        'a',
        'a',
        'a',
    ]);
    expect(await fetchSongsByItemType(args, LibraryItem.PLAYLIST, ['a', 'b'])).toEqual([
        { id: 'a' },
        { id: 'b' },
    ]);
    expect(controller.getPlaylistSongList).toHaveBeenCalledTimes(2);
});

// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { playlistsQueries, tracksToAdd } from '/@/renderer/features/playlists/api/playlists-api';
import {
    useAddToPlaylist,
    useRemoveFromPlaylist,
    useUpdatePlaylistTracks,
} from '/@/renderer/features/playlists/mutations/update-playlist-mutation';
import { queryClient } from '/@/renderer/lib/react-query';

const mocks = vi.hoisted(() => ({ read: vi.fn(), recent: vi.fn(), write: vi.fn() }));
vi.mock('/@/renderer/store', () => ({ useCurrentServerId: () => 'a' }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('/@/renderer/features/playlists/hooks/use-recent-playlists', () => ({
    useRecentPlaylists: () => ({ addRecentPlaylist: mocks.recent }),
}));
vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            addToPlaylist: mocks.write,
            getPlaylistSongIds: mocks.read,
            removeFromPlaylist: mocks.write,
            setPlaylistSongs: mocks.write,
        },
    },
}));

const apiClientProps = { serverId: 'a' };
const id = 'mix';
const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.resetAllMocks();
});

it.each(['add', 'remove', 'replace'])(
    'refreshes only the changed playlist after %s',
    async (action) => {
        const { result } = renderHook(
            () => ({
                add: useAddToPlaylist(),
                remove: useRemoveFromPlaylist(),
                replace: useUpdatePlaylistTracks(),
            }),
            { wrapper },
        );
        const read = vi.fn().mockResolvedValueOnce(['first']).mockResolvedValueOnce(['new']);
        const ids = (serverId: string, playlistId: string) =>
            playlistsQueries.songListIds(serverId, playlistId).queryKey;
        const options = { queryFn: read, queryKey: ids('a', id) };
        await queryClient.fetchQuery(options);
        for (const key of [ids('b', id), ids('a', 'other')])
            queryClient.setQueryData(key, ['other']);
        mocks.write.mockResolvedValue(null);
        if (action === 'add')
            await result.current.add.mutateAsync({
                apiClientProps,
                body: { songId: ['new'] },
                query: { id },
            });
        if (action === 'remove')
            await result.current.remove.mutateAsync({
                apiClientProps,
                query: { id, songId: ['first'] },
            });
        if (action === 'replace')
            await result.current.replace.mutateAsync({
                apiClientProps,
                body: { id, songIds: ['new'] },
            });
        expect(await queryClient.fetchQuery(options)).toEqual(['new']);
        for (const queryKey of [ids('b', id), ids('a', 'other')])
            expect(await queryClient.fetchQuery({ queryFn: read, queryKey })).toEqual(['other']);
        expect(read).toHaveBeenCalledTimes(2);
        expect(mocks.recent).toHaveBeenCalledTimes(action === 'add' ? 1 : 0);
    },
);

it('keeps valid IDs and recent playlists unchanged on a rejected add', async () => {
    const { result } = renderHook(() => useAddToPlaylist(), { wrapper });
    const key = playlistsQueries.songListIds('a', id).queryKey;
    queryClient.setQueryData(key, ['first']);
    mocks.write.mockRejectedValue(new Error('denied'));
    await expect(
        result.current.mutateAsync({ apiClientProps, body: { songId: ['new'] }, query: { id } }),
    ).rejects.toThrow('denied');
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
    expect(mocks.recent).not.toHaveBeenCalled();
});

it('skips the lookup when disabled and preserves input order and batch repeats', async () => {
    const incoming = ['b', 'a', 'b', 'c'];
    expect(await tracksToAdd(queryClient, 'a', id, incoming, false)).toEqual(incoming);
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockResolvedValue({ items: ['a'] });
    expect(await tracksToAdd(queryClient, 'a', id, incoming, true)).toEqual(['b', 'b', 'c']);
    expect(await tracksToAdd(queryClient, 'a', id, ['a'], true)).toEqual([]);
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith({
        apiClientProps: { serverId: 'a', signal: expect.any(AbortSignal) },
        query: { id },
    });
});

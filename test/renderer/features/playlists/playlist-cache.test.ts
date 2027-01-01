import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';

import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';

const api = vi.hoisted(() => ({ getPlaylistDetail: vi.fn(), getPlaylistSongList: vi.fn() }));
vi.mock('/@/renderer/api', () => ({ api: { controller: api } }));

it('reuses embedded songs once without overwriting edits, other servers or explicit refreshes', async () => {
    const client = new QueryClient();
    const args = { query: { id: 'mix' }, serverId: 'a' };
    const detail = { _serverId: 'a', id: 'mix' };
    const songs = playlistsQueries.songList(args);
    const tracks = { items: [{ id: '1' }], startIndex: 0, totalRecordCount: 1 };
    api.getPlaylistDetail.mockResolvedValue({ ...detail, tracks });
    expect(await client.fetchQuery(playlistsQueries.detail(args))).toEqual(detail);
    expect(client.getQueryData(songs.queryKey)).toEqual(tracks);
    expect(
        client.getQueryData(playlistsQueries.songList({ ...args, serverId: 'b' }).queryKey),
    ).toBeUndefined();
    const edited = { ...tracks, items: [] };
    client.setQueryData(songs.queryKey, edited);
    await client.fetchQuery(playlistsQueries.detail(args));
    expect(client.getQueryData(songs.queryKey)).toEqual(edited);
    expect(api.getPlaylistSongList).not.toHaveBeenCalled();
    api.getPlaylistSongList.mockResolvedValue(tracks);
    await client.fetchQuery(songs);
    expect(api.getPlaylistSongList).toHaveBeenCalledOnce();
    client.clear();
});

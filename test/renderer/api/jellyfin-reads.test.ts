import { beforeEach, expect, it, vi } from 'vitest';

import { JellyfinController as api } from '/@/renderer/api/jellyfin/jellyfin-controller';
import { ServerType, SongListSort, SortOrder } from '/@/shared/types/domain-types';

const client = vi.hoisted(() => ({
    getFolder: vi.fn(),
    getInstantMix: vi.fn(),
    getMusicFolderList: vi.fn(),
    getSimilarSongs: vi.fn(),
}));
vi.mock('/@/renderer/api/jellyfin/jellyfin-api', () => ({ jfApiClient: () => client }));
vi.mock('/@/renderer/store/auth.store', () => ({}));
vi.mock('/@/renderer/store/player.store', () => ({}));

const apiClientProps = {
    server: {
        credential: '',
        enableAudiobooks: true,
        id: 's',
        name: 'test',
        type: ServerType.JELLYFIN,
        url: '',
        userId: 'u',
        username: 'listener',
    },
    serverId: 's',
};
const sort = { sortBy: SongListSort.NAME, sortOrder: SortOrder.ASC };
const song = (Id: string) => ({
    Album: 'Piano',
    Id,
    MediaSources: [{ MediaStreams: [] }],
    Name: Id,
    Type: 'Audio',
});
const page = (...Items: unknown[]) => ({ body: { Items }, status: 200 });
const mix = { count: 2, songId: 'seed' };
beforeEach(() => vi.resetAllMocks());

it.each([true, false])('filters and sorts the library root (scoped %s)', async (scoped) => {
    const request = scoped ? client.getFolder : client.getMusicFolderList;
    request.mockResolvedValue(
        page(
            { Id: '1', Name: 'Jazz', Type: 'Folder' },
            { Id: '2', Name: 'jam', Type: 'Folder' },
            { Id: '3', Name: 'Pop', Type: 'Folder' },
            song('Jazz'),
            { ...song('Jazz'), Type: 'AudioBook' },
        ),
    );
    const folder = await api.getFolder({
        apiClientProps,
        query: {
            ...sort,
            id: '0',
            musicFolderId: scoped ? ['f', 'g'] : undefined,
            searchTerm: 'JA',
        },
    });
    expect(request).toHaveBeenCalledWith({
        params: { userId: 'u' },
        ...(scoped ? { query: { ParentId: 'f' } } : {}),
    });
    expect(folder.name).toBe('~');
    expect(folder.children?.folders.map((entry) => entry.id)).toEqual(['2', '1']);
    expect(folder.children?.songs).toEqual([]);
});

it('searches child tracks by album even when the parent lookup fails', async () => {
    client.getFolder
        .mockResolvedValueOnce(
            page(
                { ...song('a'), ParentId: 'p' },
                { ...song('book'), Type: 'AudioBook' },
                { ...song('missing'), MediaSources: undefined },
                { ...song('b'), Album: 'Violin' },
            ),
        )
        .mockResolvedValueOnce({ status: 404 });
    const folder = await api.getFolder({
        apiClientProps,
        query: { ...sort, id: 'inner', searchTerm: 'piano' },
    });
    expect(folder).toMatchObject({ name: 'Unknown folder', parentId: 'p' });
    expect(folder.children?.songs.map((entry) => entry.id)).toEqual(['a', 'book']);
});

it('uses artist and album ids for instant mix without removing matching song ids', async () => {
    client.getInstantMix.mockResolvedValue(page(song('seed')));
    const albums = await api.getAlbumRadio({
        apiClientProps,
        query: { albumId: 'seed', count: 2 },
    });
    const artists = await api.getArtistRadio({ apiClientProps, query: { artistId: 'artist' } });
    expect(albums[0].id).toBe('seed');
    expect(artists[0].id).toBe('seed');
    expect(client.getInstantMix.mock.calls.map(([args]) => args.params.itemId)).toEqual([
        'seed',
        'artist',
    ]);
});

it('falls back to instant mix when similar songs only return the seed', async () => {
    client.getSimilarSongs.mockResolvedValue(page(song('seed')));
    client.getInstantMix.mockResolvedValue(page(song('seed'), song('other')));
    const songs = await api.getSimilarSongs({ apiClientProps, query: mix });
    expect(songs.map((entry) => entry.id)).toEqual(['other']);
    expect(client.getSimilarSongs.mock.calls).toEqual(client.getInstantMix.mock.calls);
});

it('honors instant mix preference and propagates failures', async () => {
    client.getInstantMix.mockResolvedValue({ status: 403 });
    const server = { ...apiClientProps.server, preferInstantMix: true };
    await expect(
        api.getSimilarSongs({ apiClientProps: { ...apiClientProps, server }, query: mix }),
    ).rejects.toThrow('Failed to get similar songs');
    expect(client.getSimilarSongs).not.toHaveBeenCalled();
});

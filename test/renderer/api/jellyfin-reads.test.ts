import { beforeEach, expect, it, vi } from 'vitest';

import { JellyfinController as api } from '/@/renderer/api/jellyfin/jellyfin-controller';
import { AlbumListSort, ServerType, SongListSort, SortOrder } from '/@/shared/types/domain-types';

const client = vi.hoisted(() => ({
    getAlbumList: vi.fn(),
    getFolder: vi.fn(),
    getInstantMix: vi.fn(),
    getMusicFolderList: vi.fn(),
    getSimilarSongs: vi.fn(),
    getSongList: vi.fn(),
    getTopSongsList: vi.fn(),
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

it.each([0, 50, 51])('keeps query options and totals for %i album ids', async (n) => {
    const albumIds = n ? Array.from({ length: n }, (_, index) => String(index)) : undefined;
    client.getSongList.mockResolvedValue({
        body: {
            Items: [
                { ...song('match'), AlbumId: '0' },
                { ...song('other'), AlbumId: 'name-match' },
            ],
            TotalRecordCount: 1200,
        },
        status: 200,
    });
    const query = {
        ...sort,
        _custom: { SortBy: 'Random', Years: 'ignored' },
        albumIds,
        limit: -1,
        maxYear: 2022,
        minYear: 2020,
        startIndex: 4,
    };
    const result = await api.getSongList({ apiClientProps, query });
    const calls = client.getSongList.mock.calls;
    expect(calls.map(([request]) => request.query.AlbumIds)).toEqual(
        n > 50 ? [albumIds?.slice(0, 50).join(','), '50'] : [albumIds?.join(',')],
    );
    for (const [request] of calls) {
        expect(request.query).toMatchObject({
            Limit: undefined,
            SortBy: 'Random',
            StartIndex: 4,
            Years: '2020,2021,2022',
        });
    }
    expect(result.startIndex).toBe(4);
    expect(result.items.map((item) => item.id)).toEqual(
        n === 0 ? ['match', 'other'] : n === 50 ? ['match'] : ['match', 'other', 'match', 'other'],
    );
    expect(result.totalRecordCount).toBe(n === 0 ? 1200 : result.items.length);
});

it.each(['favorite', 'community', 'personal'] as const)(
    'preserves %s artist song ranking',
    async (type) => {
        client.getTopSongsList.mockResolvedValue({
            body: {
                Items: [song('one'), { ...song('two'), UserData: { PlayCount: 2 } }],
                TotalRecordCount: 15,
            },
            status: 200,
        });
        const query = { artist: 'Artist', artistId: 'a', limit: 2 };
        const result =
            type === 'favorite'
                ? await api.getFavoriteSongs({ apiClientProps, query })
                : await api.getTopSongs({ apiClientProps, query: { ...query, type } });
        const request = client.getTopSongsList.mock.calls[0][0].query;
        expect(request.SortBy).toBe(
            type === 'community' ? 'CommunityRating,SortName' : 'PlayCount,SortName',
        );
        expect(Object.hasOwn(request, 'IsFavorite')).toBe(type === 'favorite');
        expect(result.items.map((item) => item.id)).toEqual(
            type === 'personal' ? ['two', 'one'] : ['one', 'two'],
        );
        expect(result.totalRecordCount).toBe(15);
    },
);

it.each([
    [true, 'ContributingArtistIds'],
    [false, 'AlbumArtistIds'],
    [undefined, 'ArtistIds'],
] as const)('applies compilation filter %s via %s', async (compilation, key) => {
    client.getAlbumList.mockResolvedValue(page());
    const query = {
        artistIds: ['first', 'second'],
        compilation,
        favorite: false,
        genreIds: ['1', '2'],
        musicFolderId: ['f', 'g'],
        sortBy: AlbumListSort.NAME,
        sortOrder: SortOrder.ASC,
        startIndex: 0,
    };
    await api.getAlbumList({ apiClientProps, query });
    expect(client.getAlbumList.mock.calls[0][0].query).toMatchObject({
        GenreIds: '1,2',
        IsFavorite: false,
        [key]: 'first,second',
        ParentId: 'f',
        StartIndex: 0,
    });
});

it('retains artist and genre identities while preferring track art over album art', async () => {
    const fields = {
        AlbumArtists: [{ Id: 'artist', Name: 'A' }],
        GenreItems: [{ Id: 'rock', Name: 'Rock' }],
        ImageTags: { Primary: 'v1' },
    };
    const album = { ...fields, Id: 'album', Name: 'Album' };
    const track = { ...song('track'), ...fields, AlbumId: 'album', AlbumPrimaryImageTag: 'v2' };
    client.getAlbumList.mockResolvedValue(page(album));
    client.getSongList.mockResolvedValue(page(track, { ...track, ImageTags: {} }));
    const query = { sortBy: AlbumListSort.NAME, sortOrder: SortOrder.ASC, startIndex: 0 };
    const albums = await api.getAlbumList({ apiClientProps, query });
    const songs = await api.getSongList({ apiClientProps, query: { ...sort, startIndex: 0 } });
    expect(songs.items.map((song) => song.imageId)).toEqual(['track|v1', 'album|v2']);
    expect(albums.items[0]).toMatchObject({
        artists: [{ id: 'artist', imageId: 'artist' }],
        genres: [{ _serverId: 's', id: 'rock', imageId: null }],
        imageId: 'album|v1',
    });
    expect(songs.items[0]).toMatchObject({
        albumArtists: albums.items[0].albumArtists,
        artists: [{ id: 'artist', imageId: null }],
        genres: albums.items[0].genres,
    });
});

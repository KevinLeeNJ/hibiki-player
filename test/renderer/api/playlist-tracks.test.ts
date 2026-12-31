import { beforeEach, expect, it, vi } from 'vitest';

import { JellyfinController } from '/@/renderer/api/jellyfin/jellyfin-controller';
import { LocalController } from '/@/renderer/api/local/local-controller';
import { NavidromeController } from '/@/renderer/api/navidrome/navidrome-controller';
import { SubsonicController } from '/@/renderer/api/subsonic/subsonic-controller';
import { ServerType, SongListSort, SortOrder } from '/@/shared/types/domain-types';

const { jf, local, nd, ss } = vi.hoisted(() => ({
    jf: vi.fn(),
    local: vi.fn(),
    nd: vi.fn(),
    ss: vi.fn(),
}));

vi.mock('/@/renderer/api/jellyfin/jellyfin-api', () => ({
    jfApiClient: () => ({ getPlaylistSongList: jf }),
}));
vi.mock('/@/renderer/api/navidrome/navidrome-api', () => ({
    ndApiClient: () => ({ getPlaylistSongList: nd }),
}));
vi.mock('/@/renderer/api/subsonic/subsonic-api', () => ({
    ssApiClient: () => ({ getPlaylist: ss }),
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ hostBridge: { localLibrary: { query: local } } }),
}));
vi.mock('/@/renderer/store/auth.store', () => ({}));
vi.mock('/@/renderer/store/player.store', () => ({}));
vi.mock('/@/renderer/features/player/components/audio-players', () => ({}));
vi.mock('/@/renderer/utils', () => ({}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: {} }));

const args = (type: ServerType, userId: null | string = 'listener') => ({
    apiClientProps: {
        server: {
            credential: '',
            enableAudiobooks: true,
            id: 'library',
            name: 'test',
            type,
            url: '',
            userId,
            username: 'listener',
        },
        serverId: 'library',
    },
    query: { id: 'playlist' },
});
const ids = ['b', 'a', 'b'];
const artists = [
    { id: '1', name: 'Same' },
    { id: '2', name: 'Same' },
];

const songs = ids.map((id) => ({ album: '', artists, id, title: id }));
const entry = songs.map((song) => ({
    ...song,
    contentType: 'audio/flac',
    replayGain: { trackGain: 0 },
}));

beforeEach(() => {
    vi.clearAllMocks();
    local.mockResolvedValue({
        songs: songs.map((song) => ({ ...song, albumName: '', coverId: null, rgTrackGain: 0 })),
    });
    ss.mockResolvedValue({ body: { playlist: { entry } }, status: 200 });
    nd.mockResolvedValue({
        body: {
            data: songs.map(({ id, title }, i) => ({
                album: '',
                id: String(i),
                mediaFileId: id,
                participants: { artist: artists },
                rgTrackGain: 0,
                title,
            })),
            headers: new Headers({ 'x-total-count': '7' }),
        },
        status: 200,
    });
    jf.mockResolvedValue({
        body: {
            Items: ids.map((Id) => ({
                Album: '',
                ArtistItems: artists.map(({ id, name }) => ({ Id: id, Name: name })),
                Id,
                MediaSources: [{}],
                Name: Id,
                NormalizationGain: 0,
            })),
            TotalRecordCount: 7,
        },
        status: 200,
    });
});

it.each([
    [ServerType.LOCAL, LocalController, local, 3],
    [ServerType.SUBSONIC, SubsonicController, ss, 3],
    [ServerType.NAVIDROME, NavidromeController, nd, 7],
    [ServerType.JELLYFIN, JellyfinController, jf, 7],
] as const)(
    'preserves %s playlist order and totals with one request per read',
    async (type, controller, fetch, totalRecordCount) => {
        const input = args(type);
        const page = { startIndex: 0, totalRecordCount };
        expect(await controller.getPlaylistSongIds(input)).toEqual({ ...page, items: ids });
        expect(fetch).toHaveBeenCalledOnce();
        const tracks = await controller.getPlaylistSongList(input);
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(tracks).toMatchObject(page);
        expect(tracks.items.map((song) => song.id)).toEqual(ids);
        expect(tracks.items[0]).toMatchObject({
            _serverId: 'library',
            album: '',
            artists,
            gain: { track: 0 },
            imageId: null,
        });
    },
);

it('omits metadata only for Jellyfin ID requests and rejects missing users before fetching', async () => {
    const input = args(ServerType.JELLYFIN);
    await expect(
        JellyfinController.getPlaylistSongIds(args(ServerType.JELLYFIN, null)),
    ).rejects.toThrow('No userId');
    expect(jf).not.toHaveBeenCalled();
    await JellyfinController.getPlaylistSongIds(input);
    await JellyfinController.getPlaylistSongList(input);
    expect(jf.mock.calls[0][0]).toEqual({
        params: { id: 'playlist' },
        query: { IncludeItemTypes: 'Audio,AudioBook', UserId: 'listener' },
    });
    expect(jf.mock.calls[1][0].query.Fields).toContain('MediaSources');
    jf.mockResolvedValue({ status: 403 });
    await expect(JellyfinController.getPlaylistSongIds(input)).rejects.toThrow(
        'Failed to get playlist song list IDs',
    );
    await expect(JellyfinController.getPlaylistSongList(input)).rejects.toThrow(
        /^Failed to get playlist song list$/,
    );
});

it('treats a missing local playlist as empty only for track reads', async () => {
    local.mockResolvedValue(null);
    const input = args(ServerType.LOCAL);
    const empty = { items: [], startIndex: 0, totalRecordCount: 0 };
    await expect(LocalController.getPlaylistSongList(input)).resolves.toEqual(empty);
    await expect(LocalController.getPlaylistSongIds(input)).resolves.toEqual(empty);
    await expect(LocalController.getPlaylistDetail(input)).rejects.toThrow('Playlist not found');
    expect(local).toHaveBeenCalledWith('library', 'getPlaylistDetail', { id: 'playlist' });
});

it('preserves local library page metadata and requests just one row for counts', async () => {
    const { apiClientProps } = args(ServerType.LOCAL);
    const query = {
        albumArtistIds: ['ar'],
        favorite: false,
        limit: 20,
        musicFolderId: 'folder',
        sortBy: SongListSort.NAME,
        sortOrder: SortOrder.ASC,
    };
    local.mockResolvedValue({
        items: [{ ...songs[0], albumName: '', coverId: null }],
        startIndex: 40,
        totalRecordCount: 88,
    });
    expect(
        await LocalController.getSongList({ apiClientProps, query: { ...query, startIndex: 40 } }),
    ).toMatchObject({
        items: [{ _serverId: 'library', id: 'b' }],
        startIndex: 40,
        totalRecordCount: 88,
    });
    expect(await LocalController.getSongListCount({ apiClientProps, query })).toBe(88);
    const filters = { artistIds: ['ar'], favorite: false, musicFolderIds: ['folder'] };
    expect(local.mock.calls).toMatchObject([
        ['library', 'getSongs', { ...filters, limit: 20, startIndex: 40 }],
        ['library', 'getSongs', { ...filters, limit: 1, startIndex: 0 }],
    ]);
    local.mockRejectedValueOnce(new Error('unavailable'));
    await expect(LocalController.getSongListCount({ apiClientProps, query })).rejects.toThrow(
        'unavailable',
    );
});

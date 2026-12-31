// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SubsonicController } from '/@/renderer/api/subsonic/subsonic-controller';
import {
    AlbumArtistListSort,
    ArtistListSort,
    LibraryItem,
    PlaylistListSort,
    ServerType,
    SongListSort,
    SortOrder,
    StructuredLyric,
} from '/@/shared/types/domain-types';
import { ServerFeature, ServerFeatures } from '/@/shared/types/features-types';

const request = vi.hoisted(() => vi.fn());
vi.mock('axios', () => ({
    default: {
        create: () => ({
            defaults: {},
            interceptors: { response: { use: vi.fn() } },
            request,
        }),
        isAxiosError: () => false,
    },
    isAxiosError: () => false,
}));
vi.mock('/@/i18n/i18n', () => ({
    default: { on: vi.fn(), t: (key: string) => key },
    detectInitialLanguage: () => 'en',
}));
vi.mock('/@/renderer/store', () => ({
    useAuthStore: { getState: () => ({}) },
    useSettingsStore: { getState: () => ({}) },
}));
vi.mock('/@/renderer/api/response-validation', () => ({ validateResponse: vi.fn() }));
vi.mock('/@/renderer/api/utils', () => ({ authenticationFailure: vi.fn() }));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn(), warn: vi.fn() } }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('/@/renderer/features/player/components/audio-players', () => ({
    getDefaultTranscodingProfiles: vi.fn(),
    getDirectPlayProfiles: vi.fn(),
}));

// No Navidrome credential: basic features must not need its native API.
const args = (features: ServerFeatures = {}) => ({
    apiClientProps: {
        server: {
            credential: 'u=listener&s=salt&t=token',
            features,
            id: 'server',
            name: 'Navidrome',
            type: ServerType.SUBSONIC,
            url: 'https://music.example',
            userId: null,
            username: 'listener',
        },
        serverId: 'server',
    },
});
const song = { contentType: 'audio/flac', duration: 10, id: '1', size: 5, title: 'Song' };
const artist = [
    { id: '1', name: 'Clay', roles: ['composer'] },
    { id: '2', name: 'Cleo', roles: ['artist'], starred: '2024-01-01' },
    { id: '3', name: 'Cloud' },
    { id: '4', name: 'Skip' },
];
const responses: Record<string, unknown> = {
    'getAlbum.view': { album: { id: 'a', name: 'Album', song: [song] } },
    'getArtists.view': { artists: { index: [{ artist }] } },
    'getIndexes.view': { indexes: { index: [{ artist }] } },
    'getLyricsBySongId.view': { lyricsList: { structuredLyrics: [] } },
    'getMusicDirectory.view': {
        directory: {
            child: [
                { ...song, album: 'Cloud' },
                { id: 'a', isDir: true, title: 'Other' },
            ],
            id: '3',
            title: 'Root',
        },
    },
    'getOpenSubsonicExtensions.view': {
        openSubsonicExtensions: [
            { name: 'songLyrics', versions: [1, 2] },
            { name: 'playbackReport', versions: [1] },
        ],
    },
    'getPlaylists.view': { playlists: { playlist: [] } },
    'getSimilarSongs2.view': { similarSongs2: { song: [song] } },
    'getSimilarSongs.view': { similarSongs: { song: [song] } },
    'getSong.view': { song },
    'getUser.view': { user: { adminRole: false, username: 'listener' } },
    'ping.view': { openSubsonic: true, serverVersion: '0.58.0', version: '1.16.1' },
    'search3.view': { searchResult3: { song: [song] } },
};
const called = () =>
    request.mock.calls.map(([config]) => new URL(config.url).pathname.replace('/rest/', ''));

beforeEach(() => {
    request.mockReset().mockImplementation(async ({ url }: { url: string }) => ({
        data: {
            'subsonic-response': { status: 'ok', ...(responses[url.split('/').pop()!] as object) },
        },
        headers: {},
        status: 200,
    }));
});

describe('Subsonic service boundary', () => {
    it('signs in, browses, searches and edits through /rest only', async () => {
        await SubsonicController.authenticate('https://music.example/', {
            password: 'secret',
            username: 'listener',
        });
        await SubsonicController.getAlbumDetail({ ...args(), query: { id: 'a' } });
        expect((await SubsonicController.getSongDetail({ ...args(), query: { id: '1' } })).id).toBe(
            '1',
        );
        await SubsonicController.search({
            ...args(),
            query: { query: 'song', songLimit: 5, songStartIndex: 0 },
        });
        await SubsonicController.getPlaylistList({
            ...args(),
            query: { sortBy: PlaylistListSort.NAME, sortOrder: SortOrder.ASC, startIndex: 0 },
        });
        await SubsonicController.createFavorite({
            ...args(),
            query: { id: ['1'], type: LibraryItem.SONG },
        });

        expect(request.mock.calls.length).toBe(6);
        for (const [config] of request.mock.calls) {
            expect(config.url).toMatch(/^https:\/\/music\.example\/rest\/\w+\.view$/);
            expect(JSON.stringify(config)).not.toContain('secret');
        }
    });

    it('enables optional features only from reported extensions', async () => {
        const supported = await SubsonicController.getServerInfo(args());
        expect(supported.features).toMatchObject({
            lyricsMultipleStructured: [1, 2],
            reportPlayback: [1],
        });
        expect(supported.features).not.toHaveProperty('serverPlayQueue');

        request.mockResolvedValueOnce({
            data: { 'subsonic-response': { status: 'ok', version: '1.16.1' } },
            headers: {},
            status: 200,
        });
        expect(await SubsonicController.getServerInfo(args())).toEqual({
            features: {},
            version: '1.16.1',
        });
    });

    it('asks for structured and enhanced lyrics only when supported', async () => {
        const load = (versions?: number[]) =>
            SubsonicController.getStructuredLyrics!({
                ...args(versions && { [ServerFeature.LYRICS_MULTIPLE_STRUCTURED]: versions }),
                query: { songId: '1' },
            });
        expect((await load()) as StructuredLyric[]).toEqual([]);
        expect(request).not.toHaveBeenCalled();
        await load([1]);
        expect(request.mock.calls[0][0].params).not.toHaveProperty('enhanced');
        await load([1, 2]);
        expect(request.mock.calls[1][0].params.enhanced).toEqual(['true']);
    });

    it('submits one playback record and keeps playback reports out of the count', async () => {
        const reporting = args({ [ServerFeature.REPORT_PLAYBACK]: [1] });
        const query = { id: '1', mediaType: 'song' as const, playbackRate: 1, position: 1200.4 };
        await SubsonicController.scrobble({ ...reporting, query: { ...query, submission: true } });
        expect(called()).toEqual(['scrobble.view']);

        request.mockClear();
        await SubsonicController.scrobble({
            ...reporting,
            query: { ...query, event: 'start', submission: false },
        });
        expect(called()).toEqual(['scrobble.view', 'reportPlayback.view', 'reportPlayback.view']);
        expect(request.mock.calls[0][0].params.submission).toEqual(['false']);
        expect(request.mock.calls[1][0].params.ignoreScrobble).toEqual(['true']);
    });
});

it('separates album artist favorites from performer roles and retains unknown roles', async () => {
    const query = { favorite: true, searchTerm: 'CL', sortOrder: SortOrder.ASC, startIndex: 0 };
    const albums = await SubsonicController.getAlbumArtistList({
        ...args(),
        query: { ...query, sortBy: AlbumArtistListSort.NAME },
    });
    const artists = await SubsonicController.getArtistList({
        ...args(),
        query: { ...query, role: 'composer', sortBy: ArtistListSort.NAME },
    });
    expect(albums.items.map((item) => item.name)).toEqual(['Cleo']);
    expect(artists.items.map((item) => item.name)).toEqual(['Clay', 'Cloud']);
    expect(called()).toEqual(['getArtists.view', 'getArtists.view']);
});

it('removes the seed only from similar song requests', async () => {
    const album = await SubsonicController.getAlbumRadio({ ...args(), query: { albumId: '1' } });
    const artist = await SubsonicController.getArtistRadio({ ...args(), query: { artistId: '1' } });
    const matches = await SubsonicController.getSimilarSongs({ ...args(), query: { songId: '1' } });
    expect([album[0].id, artist[0].id]).toEqual(['1', '1']);
    expect(matches).toEqual([]);
    expect(called()).toEqual([
        'getSimilarSongs.view',
        'getSimilarSongs2.view',
        'getSimilarSongs.view',
    ]);
});

it('searches the root index by name and nested songs by album', async () => {
    const query = { searchTerm: 'CLO', sortBy: SongListSort.NAME, sortOrder: SortOrder.ASC };
    const folder = (id: string) =>
        SubsonicController.getFolder({ ...args(), query: { ...query, id } });
    const root = await folder('0');
    const nested = await folder('3');
    expect(root.children?.folders.map((item) => item.name)).toEqual(['Cloud']);
    expect(nested.children?.folders).toEqual([]);
    expect(nested.children?.songs.map((item) => item.id)).toEqual(['1']);
});

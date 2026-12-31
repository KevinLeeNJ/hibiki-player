import type { RawLocalAlbum, RawLocalTrack } from '/@/renderer/api/local/local-normalize';
import type { Song } from '/@/shared/types/domain-types';

import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getAlbumDetail: vi.fn(),
    getAlbumList: vi.fn(),
    getSongDetail: vi.fn(),
    localRecEnabled: false,
    randomQuery: vi.fn(),
    recAlbums: vi.fn(),
    recGenres: vi.fn(),
    recSongs: vi.fn(),
    similarQuery: vi.fn(),
    streamingSimilar: vi.fn(),
}));

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getAlbumDetail: mocks.getAlbumDetail,
            getAlbumList: mocks.getAlbumList,
            getSongDetail: mocks.getSongDetail,
        },
    },
}));

vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        list: () => ({ queryFn: async () => ({ items: [] }), queryKey: ['list'] }),
        random: (args: unknown) => ({ queryFn: mocks.randomQuery, queryKey: ['random', args] }),
        similar: (args: unknown) => ({ queryFn: mocks.similarQuery, queryKey: ['similar', args] }),
    },
}));

vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    readSongFeatures: async () => new Map(),
    waitForSongFeatures: async () => undefined,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useSettingsStore: {
        getState: () => ({
            localRecommendation: {
                enabled: mocks.localRecEnabled,
            },
            onlineSearch: {
                enabled: true,
                platforms: ['wy'],
            },
        }),
    },
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            recommendation: {
                genres: mocks.recGenres,
                modelControl: vi.fn(),
                modelStatus: vi.fn(),
                recommendAlbums: mocks.recAlbums,
                recommendSongs: mocks.recSongs,
                recordPlaybackEvent: vi.fn(),
            },
            streaming: {
                similarSongs: mocks.streamingSimilar,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: false },
    }),
}));

import i18n from '/@/i18n/i18n';
import {
    clearClassificationsForTest,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import {
    getRecommendationGenres,
    recommendAlbums,
    recommendSongs,
} from '/@/renderer/features/recommendation/recommendation-client';
import { AlbumListSort, LibraryItem, ServerType } from '/@/shared/types/domain-types';

function makeRawAlbum(id: string): RawLocalAlbum {
    return {
        albumArtistId: `ar-${id}`,
        albumArtistName: `Artist ${id}`,
        compilation: false,
        coverId: `cov-${id}`,
        createdAt: 1700000000000,
        durationMs: 2_000_000,
        favorite: false,
        genre: 'Electronic',
        genres: ['Electronic'],
        id,
        lastPlayedAt: null,
        name: `Album ${id}`,
        playCount: 2,
        ratedAt: null,
        rating: null,
        releaseDate: '2023-05-01',
        sizeBytes: 100_000_000,
        songCount: 10,
        sortName: `Album ${id}`,
        starredAt: null,
        updatedAt: 1700000000000,
        year: 2023,
    };
}

function makeRawTrack(id: string, title = `Track ${id}`): RawLocalTrack {
    return {
        albumArtistId: 'aa-1',
        albumArtistName: 'Artist',
        albumId: `al-${id}`,
        albumName: `Album ${id}`,
        albumSortName: `Album ${id}`,
        artistId: `ar-${id}`,
        artistName: `Artist ${id}`,
        bitDepth: 16,
        bitRate: 900,
        bpm: 120,
        channels: 2,
        codec: 'flac',
        comment: null,
        compilation: false,
        container: 'flac',
        coverId: `cov-${id}`,
        createdAt: 1700000000000,
        discNumber: 1,
        discSubtitle: null,
        durationMs: 200_000,
        favorite: false,
        fileName: `${id}.flac`,
        folderId: 'f1',
        genre: 'Pop',
        genres: ['Pop'],
        id,
        lastPlayedAt: null,
        libraryId: 'local-1',
        lyrics: null,
        mtimeMs: 1700000000000,
        path: `/music/${id}.flac`,
        playCount: 3,
        ratedAt: null,
        rating: null,
        relDir: '',
        releaseDate: '2024-01-01',
        rgAlbumGain: null,
        rgAlbumPeak: null,
        rgTrackGain: null,
        rgTrackPeak: null,
        sampleRate: 44100,
        sizeBytes: 10_000_000,
        sortTitle: title,
        starredAt: null,
        title,
        trackNumber: 1,
        updatedAt: 1700000000000,
        year: 2024,
    };
}

function makeSong(id: string, serverType: ServerType, serverId = 'srv-1'): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: serverId,
        _serverType: serverType,
        album: 'Album',
        albumArtistName: 'Artist',
        albumArtists: [],
        albumId: `al-${id}`,
        artistName: `Artist ${id}`,
        artists: [],
        genres: [],
        id,
        missing: false,
        name: `Song ${id}`,
    } as unknown as Song;
}

describe('recommendation-client', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        clearClassificationsForTest();
        mocks.localRecEnabled = false;
        mocks.streamingSimilar.mockResolvedValue({ errors: [], items: [] });
        mocks.randomQuery.mockResolvedValue({ items: [] });
    });

    it.each([ServerType.LOCAL, ServerType.JELLYFIN])(
        'preserves RPC filters and falls back on %s failure',
        async (serverType) => {
            mocks.localRecEnabled = true;
            mocks.recAlbums.mockRejectedValueOnce(new Error('offline'));
            mocks.getAlbumList.mockResolvedValueOnce({ items: [{ id: 'fallback' }] });
            const signal = new AbortController().signal;
            const options = {
                excludeTrackIds: ['played'],
                genreFilter: ['rock'],
                languageFilter: ['ja'],
                limit: 2,
                onlySimilar: false,
                overrides: { artistCooldown: 0 },
                profile: 'home_hero' as const,
            };
            const albums = await recommendAlbums({
                ...options,
                seedSong: makeSong('seed', serverType),
                seedTrackIds: ['a', 'a'],
                serverId: 'lib',
                serverType,
                signal,
                startIndex: 4,
            });
            expect(mocks.recAlbums).toHaveBeenCalledExactlyOnceWith({
                ...options,
                libraryId: 'lib',
                seedTrackIds: ['a', 'seed'],
            });
            expect(mocks.getAlbumList).toHaveBeenCalledWith({
                apiClientProps: { serverId: 'lib', signal },
                query: expect.objectContaining({ limit: 2, startIndex: 4 }),
            });
            expect(albums.map((a) => a.id)).toEqual(['fallback']);
        },
    );

    it('retains the ranked cloud order through partial detail failures and limits lookups', async () => {
        mocks.localRecEnabled = true;
        const ids = Array.from({ length: 14 }, (_, i) => String(i));
        const signal = new AbortController().signal;
        mocks.recAlbums.mockResolvedValue({
            albums: [{ _itemType: LibraryItem.ALBUM, id: '1' }],
            items: ids.map((albumId) => ({ albumId })),
        });
        mocks.getAlbumDetail
            .mockRejectedValueOnce(new Error('missing'))
            .mockImplementation(({ query }) => ({ id: query.id }));
        mocks.getAlbumList.mockResolvedValueOnce({ items: [{ id: 'more' }] });
        const albums = await recommendAlbums({
            limit: 14,
            profile: 'auto_dj',
            serverId: 'lib',
            serverType: ServerType.SUBSONIC,
            signal,
        });
        expect(mocks.getAlbumDetail).toHaveBeenCalledTimes(12);
        expect(mocks.getAlbumDetail).toHaveBeenNthCalledWith(2, {
            apiClientProps: { serverId: 'lib', signal },
            query: { id: '2' },
        });
        expect(albums.map((album) => album.id)).toEqual([...ids.slice(1, 13), 'more']);
    });

    it('routes local auto_dj and related requests to backend recommendSongs and normalizes tracks in item order', async () => {
        mocks.recSongs.mockResolvedValue({
            items: [
                { reasons: ['clap'], score: 0.9, trackId: 't2' },
                { reasons: ['item2vec'], score: 0.8, trackId: 't1' },
            ],
            tracks: [makeRawTrack('t1', 'First Raw'), makeRawTrack('t2', 'Second Raw')],
        });

        const songs = await recommendSongs({
            excludeTrackIds: ['q1'],
            limit: 10,
            onlySimilar: true,
            profile: 'auto_dj',
            queryClient: new QueryClient(),
            seedSong: makeSong('seed', ServerType.LOCAL, 'local-1'),
            seedSongs: [
                makeSong('seed', ServerType.LOCAL, 'local-1'),
                makeSong('prev', ServerType.LOCAL, 'local-1'),
            ],
            serverId: 'local-1',
            serverType: ServerType.LOCAL,
        });

        expect(mocks.recSongs).toHaveBeenCalledWith(
            expect.objectContaining({
                excludeTrackIds: ['q1'],
                libraryId: 'local-1',
                limit: 10,
                onlySimilar: true,
                profile: 'auto_dj',
                seedTrackIds: ['seed', 'prev'],
            }),
        );
        expect(mocks.similarQuery).not.toHaveBeenCalled();
        expect(songs.map((s) => s.id)).toEqual(['t2', 't1']);
        expect(songs[0]._serverType).toBe(ServerType.LOCAL);
        expect(songs[0]._serverId).toBe('local-1');
        expect(songs[0].name).toBe('Second Raw');
    });

    it('passes genreFilter for local genre radio requests', async () => {
        mocks.recSongs.mockResolvedValue({
            items: [{ reasons: ['clap'], score: 0.85, trackId: 'g1' }],
            tracks: [makeRawTrack('g1', 'Genre Hit')],
        });

        const songs = await recommendSongs({
            genreFilter: ['electronic'],
            limit: 50,
            onlySimilar: false,
            profile: 'related',
            queryClient: new QueryClient(),
            serverId: 'local-1',
            serverType: ServerType.LOCAL,
        });

        expect(mocks.recSongs).toHaveBeenCalledWith(
            expect.objectContaining({
                genreFilter: ['electronic'],
                libraryId: 'local-1',
                limit: 50,
                onlySimilar: false,
                profile: 'related',
            }),
        );
        expect(songs.map((s) => s.id)).toEqual(['g1']);
    });

    it('samples once per fallback query using the classified genre ID', async () => {
        mocks.similarQuery.mockResolvedValue([]);
        setManualClassificationsOptimistic('srv-1', ['seed'], 'j_pop');
        await recommendSongs({
            limit: 3,
            profile: 'auto_dj',
            queryClient: new QueryClient(),
            seedSong: makeSong('seed', ServerType.SUBSONIC),
            serverId: 'srv-1',
            serverType: ServerType.SUBSONIC,
        });
        expect(mocks.similarQuery).toHaveBeenCalledTimes(1);
        expect(mocks.randomQuery).toHaveBeenCalledTimes(2);
        expect(mocks.randomQuery.mock.calls[1][0].queryKey[1].query.genre).toEqual({
            id: 'j_pop',
            name: 'j_pop',
        });
    });

    it('routes remote servers to getSimilarSongs + remote-rerank without calling local backend RPC', async () => {
        const candidates = [
            { ...makeSong('r1', ServerType.SUBSONIC), albumId: 'al1', artistName: 'Same' },
            { ...makeSong('r2', ServerType.SUBSONIC), albumId: 'al2', artistName: 'Same' },
            { ...makeSong('r3', ServerType.SUBSONIC), albumId: 'al3', artistName: 'Other' },
        ];
        mocks.similarQuery.mockResolvedValue(candidates);

        const songs = await recommendSongs({
            limit: 3,
            profile: 'auto_dj',
            queryClient: new QueryClient(),
            seedSong: makeSong('seed', ServerType.SUBSONIC),
            serverId: 'srv-1',
            serverType: ServerType.SUBSONIC,
        });

        expect(mocks.recSongs).not.toHaveBeenCalled();
        expect(mocks.similarQuery).toHaveBeenCalled();
        // With auto_dj artistCooldown=3, the second song by 'Same' is deferred.
        expect(songs.map((s) => s.id)).toEqual(['r1', 'r3']);
    });

    it('routes local home_hero albums to recommendAlbums and remote home_hero to AlbumListSort.RANDOM', async () => {
        mocks.recAlbums.mockResolvedValue({
            albums: [makeRawAlbum('a1'), makeRawAlbum('a2')],
            items: [
                { albumId: 'a2', reasons: ['rediscovery'], representativeTrackIds: [], score: 0.9 },
                { albumId: 'a1', reasons: ['clap'], representativeTrackIds: [], score: 0.7 },
            ],
        });

        const localAlbums = await recommendAlbums({
            limit: 12,
            profile: 'home_hero',
            serverId: 'local-1',
            serverType: ServerType.LOCAL,
        });
        expect(mocks.recAlbums).toHaveBeenCalledWith(
            expect.objectContaining({
                libraryId: 'local-1',
                limit: 12,
                profile: 'home_hero',
            }),
        );
        expect(localAlbums.map((a) => a.id)).toEqual(['a2', 'a1']);

        mocks.getAlbumList.mockResolvedValue({
            items: [{ id: 'remote-al-1' }],
            startIndex: 0,
            totalRecordCount: 1,
        });
        const remoteAlbums = await recommendAlbums({
            limit: 12,
            profile: 'home_hero',
            serverId: 'srv-1',
            serverType: ServerType.NAVIDROME,
        });
        expect(mocks.getAlbumList).toHaveBeenCalledWith(
            expect.objectContaining({
                query: expect.objectContaining({
                    limit: 12,
                    sortBy: AlbumListSort.RANDOM,
                }),
            }),
        );
        expect(remoteAlbums.map((a) => a.id)).toEqual(['remote-al-1']);
    });

    it('normalizes CLAP standard genres returned by recommendationGenres for local and cloud servers', async () => {
        mocks.recGenres.mockResolvedValue({
            items: [
                { albumCount: 4, id: 'city_pop', name: 'City Pop', songCount: 20, source: 'clap' },
            ],
        });
        const genres = await getRecommendationGenres('local-1');
        expect(genres).toEqual([
            expect.objectContaining({
                _itemType: LibraryItem.GENRE,
                _serverId: 'local-1',
                _serverType: ServerType.LOCAL,
                albumCount: 4,
                id: 'city_pop',
                name: 'City Pop',
                songCount: 20,
            }),
        ]);

        const cloudGenres = await getRecommendationGenres('nav-1', ServerType.NAVIDROME);
        expect(cloudGenres[0]._serverType).toBe(ServerType.NAVIDROME);
    });

    it.each([
        ['en', 'Hip-Hop'],
        ['zh-Hans', '说唱'],
    ])('maps Rust genre IDs in %s and skips empty entries', async (language, hipHop) => {
        const previous = i18n.language;
        onTestFinished(async () => {
            await i18n.changeLanguage(previous);
        });
        await i18n.changeLanguage(language);
        mocks.recGenres.mockResolvedValue({
            items: [
                { genreId: 'hip-hop', trackCount: 18 },
                { genreId: 'rnb', trackCount: 9 },
                { genreId: 'j-pop', trackCount: 15 },
                { genreId: 'city_pop', trackCount: 7 },
                { genreId: '', trackCount: 2 },
            ],
        });

        const genres = await getRecommendationGenres('local-1', ServerType.LOCAL);
        expect(genres).toEqual([
            expect.objectContaining({ id: 'hip-hop', name: hipHop, songCount: 18 }),
            expect.objectContaining({ id: 'rnb', name: 'R&B', songCount: 9 }),
            expect.objectContaining({ id: 'j-pop', name: 'J-Pop', songCount: 15 }),
            expect.objectContaining({ id: 'city_pop', name: 'City Pop', songCount: 7 }),
        ]);
    });

    it('deduplicates cross-platform online duplicates against local songs and excludeKeys', async () => {
        mocks.recSongs.mockResolvedValue({
            items: [{ reasons: ['clap'], score: 0.9, trackId: 't1' }],
            tracks: [makeRawTrack('t1', 'Night Dancer')],
        });
        mocks.streamingSimilar.mockResolvedValue({
            errors: [],
            items: [
                {
                    album: 'Single',
                    artists: ['Artist t1'],
                    durationMs: 200_000,
                    id: 'wy-dup-local',
                    platform: 'wy',
                    title: 'Night Dancer (Live)',
                },
                {
                    album: 'Queued',
                    artists: ['Queued Artist'],
                    durationMs: 200_000,
                    id: 'wy-dup-queue',
                    platform: 'wy',
                    title: 'Already Queued (Remastered)',
                },
                {
                    album: 'Fresh',
                    artists: ['Fresh Artist'],
                    durationMs: 200_000,
                    id: 'wy-fresh',
                    platform: 'wy',
                    title: 'Fresh Song',
                },
            ],
        });
        const songs = await recommendSongs({
            excludeKeys: ['alreadyqueued::queuedartist'],
            includeOnline: true,
            limit: 5,
            profile: 'auto_dj',
            queryClient: new QueryClient(),
            seedSong: makeSong('seed', ServerType.LOCAL, 'local-1'),
            serverId: 'local-1',
            serverType: ServerType.LOCAL,
        });

        expect(songs.map((s) => s.id)).toEqual(['t1', 'online:wy:wy-fresh']);
    });

    it('uses local Rust vector recall first and backfills from remote rerank for cloud servers when enabled', async () => {
        mocks.localRecEnabled = true;
        const queryClient = new QueryClient();
        const cachedSong = makeSong('c1', ServerType.NAVIDROME, 'nav-1');
        queryClient.setQueryData(['songs', 'list'], { items: [cachedSong] });

        mocks.recSongs.mockResolvedValue({
            items: [
                { reasons: ['clap'], score: 0.95, trackId: 'c1' },
                { reasons: ['clap'], score: 0.85, trackId: 'c2' },
            ],
            tracks: [],
        });
        mocks.getSongDetail.mockResolvedValueOnce(makeSong('c2', ServerType.NAVIDROME, 'nav-1'));
        mocks.similarQuery.mockResolvedValue([
            makeSong('c2', ServerType.NAVIDROME, 'nav-1'),
            makeSong('r3', ServerType.NAVIDROME, 'nav-1'),
        ]);

        const songs = await recommendSongs({
            limit: 3,
            profile: 'auto_dj',
            queryClient,
            seedSong: makeSong('seed', ServerType.NAVIDROME, 'nav-1'),
            serverId: 'nav-1',
            serverType: ServerType.NAVIDROME,
        });

        expect(mocks.recSongs).toHaveBeenCalledWith(
            expect.objectContaining({ libraryId: 'nav-1', limit: 3 }),
        );
        expect(mocks.getSongDetail).toHaveBeenCalledTimes(1);
        expect(songs.map((s) => s.id)).toEqual(['c1', 'c2', 'r3']);
    });

    it('uses local Rust recommendAlbums first and backfills from random albums for cloud servers when enabled', async () => {
        mocks.localRecEnabled = true;
        mocks.recAlbums.mockResolvedValue({
            albums: [],
            items: [{ albumId: 'al-1', reasons: ['clap'], representativeTrackIds: [], score: 0.9 }],
        });
        mocks.getAlbumDetail.mockResolvedValueOnce({
            _itemType: LibraryItem.ALBUM,
            id: 'al-1',
            name: 'Vector Album',
        });
        mocks.getAlbumList.mockResolvedValueOnce({
            items: [
                { _itemType: LibraryItem.ALBUM, id: 'al-1', name: 'Dup' },
                { _itemType: LibraryItem.ALBUM, id: 'al-2', name: 'Random Album' },
            ],
            startIndex: 0,
            totalRecordCount: 2,
        });

        const albums = await recommendAlbums({
            limit: 2,
            profile: 'home_hero',
            serverId: 'nav-1',
            serverType: ServerType.NAVIDROME,
        });

        expect(mocks.recAlbums).toHaveBeenCalledWith(
            expect.objectContaining({ libraryId: 'nav-1', limit: 2 }),
        );
        expect(albums.map((a) => a.id)).toEqual(['al-1', 'al-2']);
    });
});

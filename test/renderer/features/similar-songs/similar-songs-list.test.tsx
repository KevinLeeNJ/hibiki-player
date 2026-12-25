// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import formatDuration from 'format-duration';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    addToQueueByFetch: vi.fn(),
    biliRelated: vi.fn(),
    features: vi.fn(async () => new Map()),
    itemTableList: vi.fn(),
    list: vi.fn(),
    metadataEnrich: vi.fn(),
    playerSong: vi.fn(),
    random: vi.fn(),
    seed: vi.fn(),
    similarQueryFn: vi.fn(),
    similarSongs: vi.fn(),
    sourceStatus: vi.fn(),
    streamingSearch: vi.fn(),
    waitForSeed: vi.fn(),
}));

vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    readSongFeatures: mocks.features,
    useSongFeatures: mocks.seed,
    waitForSongFeatures: mocks.waitForSeed,
}));
vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({
        addToQueueByData: mocks.addToQueueByData,
        addToQueueByFetch: mocks.addToQueueByFetch,
    }),
}));
vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        list: (args: unknown) => ({ queryFn: mocks.list, queryKey: ['list', args] }),
        random: (args: unknown) => ({ queryFn: mocks.random, queryKey: ['random', args] }),
        similar: (args: { options?: { enabled?: boolean } }) => ({
            ...args.options,
            queryFn: mocks.similarQueryFn,
            queryKey: ['songs', 'similar'],
        }),
    },
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            metadata: {
                enrich: mocks.metadataEnrich,
            },
            streaming: {
                biliRelated: mocks.biliRelated,
                search: mocks.streamingSearch,
                similarSongs: mocks.similarSongs,
                userSources: { status: mocks.sourceStatus },
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
    isDesktop: () => true,
}));
vi.mock('/@/renderer/store', () => ({
    getServerById: () => ({ musicFolderId: ['folder'] }),
    useCurrentServerId: () => '',
    useListSettings: () => ({ table: { columns: [] } }),
    useOnlineSearchSettings: () => ({
        enabled: true,
        platforms: ['wy', 'tx', 'kw', 'kg', 'mg', 'bili'],
    }),
    usePlayerSong: () => mocks.playerSong(),
}));
vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-reorder', () => ({
    useItemListColumnReorder: () => ({ handleColumnReordered: vi.fn() }),
}));
vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-resize', () => ({
    useItemListColumnResize: () => ({ handleColumnResized: vi.fn() }),
}));
vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-column', () => ({
    ItemTableListColumn: () => null,
}));
vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list', () => ({
    ItemTableList: ({
        activeRowId,
        data,
        overrideControls,
    }: {
        activeRowId?: string;
        data: Array<{
            album?: string;
            artistName?: string;
            duration: number;
            id: string;
            name: string;
        }>;
        overrideControls?: {
            onDoubleClick?: (args: {
                event: null;
                index: number;
                internalState: { getData: () => unknown[] };
                item: unknown;
                itemType: string;
            }) => void;
            onPlay?: (args: {
                event: null;
                item: unknown;
                itemType: string;
                playType: string;
            }) => void;
        };
    }) => {
        mocks.itemTableList(data);
        return (
            <div data-active-row-id={activeRowId} data-testid="table-list">
                {data.map((item, index) => (
                    <div
                        data-testid={`row-${item.id}`}
                        key={item.id}
                        onDoubleClick={() =>
                            overrideControls?.onDoubleClick?.({
                                event: null,
                                index,
                                internalState: { getData: () => data },
                                item,
                                itemType: 'song',
                            })
                        }
                    >
                        <span>{item.name}</span>
                        {item.artistName && item.artistName !== item.name ? (
                            <span>{item.artistName}</span>
                        ) : null}
                        {item.album ? <span>{item.album}</span> : null}
                        <span>{formatDuration(item.duration)}</span>
                        <button
                            data-testid={`play-${item.id}`}
                            onClick={() =>
                                overrideControls?.onPlay?.({
                                    event: null,
                                    item,
                                    itemType: 'song',
                                    playType: 'now',
                                })
                            }
                            type="button"
                        >
                            play
                        </button>
                    </div>
                ))}
            </div>
        );
    },
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => <div>loading</div>,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    AUTO_DJ_STRATEGY: { LIBRARY_RANDOM: 'library_random', SIMILAR: 'similar' },
    useSettingsStore: {
        getState: () => ({
            onlineSearch: {
                enabled: true,
                platforms: ['wy', 'tx', 'kw', 'kg', 'mg', 'bili'],
            },
        }),
    },
}));
vi.mock('/@/renderer/features/albums/api/album-api', () => ({ albumQueries: {} }));

import { runAutoDjAlbumIds } from '/@/renderer/features/player/auto-dj/auto-dj-albums';
import { runAutoDjSongs } from '/@/renderer/features/player/auto-dj/auto-dj-songs';
import { FullScreenSimilarSongs } from '/@/renderer/features/player/components/full-screen-similar-songs';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { SimilarSongsList } from '/@/renderer/features/similar-songs/components/similar-songs-list';
import { StreamingTrack } from '/@/shared/backend/streaming';
import { LibraryItem, type QueueSong, ServerType } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const baseBiliTrack: StreamingTrack = {
    album: null,
    albumId: null,
    artists: ['UP主'],
    cleanTitle: 'Seed Song',
    coverUrl: 'https://i0.hdslb.com/bfs/archive/seed.jpg',
    durationMs: 200_000,
    extra: { bvid: 'BV1seed' },
    id: 'BV1seed',
    pageCount: 1,
    platform: 'bili',
    qualities: [],
    title: 'Seed Song',
    trackNumber: null,
    webUrl: 'https://www.bilibili.com/video/BV1seed',
    year: 2024,
};

describe('SimilarSongsList', () => {
    afterEach(() => {
        cleanup();
        mocks.addToQueueByData.mockReset();
        mocks.addToQueueByFetch.mockReset();
        mocks.random.mockReset();
        mocks.list.mockReset();
        mocks.biliRelated.mockReset();
        mocks.metadataEnrich.mockReset();
        mocks.playerSong.mockReset();
        mocks.similarSongs.mockReset();
        mocks.sourceStatus.mockReset();
        mocks.streamingSearch.mockReset();
        mocks.itemTableList.mockReset();
        mocks.similarQueryFn.mockReset();
    });

    it('renders online NetEase and QQ recommended tracks with full metadata, non-zero duration, and plays via addToQueueByData on double-click', async () => {
        mocks.similarSongs.mockResolvedValue({
            errors: [],
            items: [
                {
                    ...baseBiliTrack,
                    album: 'Fantasy',
                    albumId: 'wy-al-1',
                    artistIds: ['6452'],
                    artists: ['Jay Chou'],
                    coverUrl: 'https://p1.music.126.net/rel.jpg',
                    description: 'Classic track',
                    durationMs: 245_000,
                    genres: ['Mandopop'],
                    id: '12345',
                    platform: 'wy',
                    releaseDate: '2001-09-14',
                    title: 'NetEase Similar',
                    trackNumber: 3,
                    year: 2001,
                },
                {
                    ...baseBiliTrack,
                    album: 'JJ陆',
                    albumId: 'tx-al-2',
                    artistIds: ['001BLpXF2DyJe2'],
                    artists: ['JJ Lin'],
                    coverUrl: 'https://y.gtimg.cn/music/photo_new/T002R300x300M000tx.jpg',
                    durationMs: 212_000,
                    genres: ['Pop'],
                    id: '002QQTrack',
                    platform: 'tx',
                    title: 'QQ Similar',
                    trackNumber: 5,
                    year: 2008,
                },
            ],
        });
        const song = {
            ...streamingTrackToSong(baseBiliTrack),
            _serverId: 'online:wy',
            id: 'online:wy:999',
        };
        render(
            <QueryClientProvider client={new QueryClient()}>
                <SimilarSongsList fullScreen song={song} />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('NetEase Similar')).toBeTruthy();
        expect(screen.getByText('Jay Chou')).toBeTruthy();
        expect(screen.getByText('Fantasy')).toBeTruthy();
        expect(screen.getByText('4:05')).toBeTruthy();

        expect(screen.getByText('QQ Similar')).toBeTruthy();
        expect(screen.getByText('JJ Lin')).toBeTruthy();
        expect(screen.getByText('JJ陆')).toBeTruthy();
        expect(screen.getByText('3:32')).toBeTruthy();
        expect(screen.queryByText('0:00')).toBeNull();

        expect(mocks.similarSongs).toHaveBeenCalledWith(
            expect.objectContaining({ platform: 'wy', trackId: '999' }),
        );
        expect(mocks.similarQueryFn).not.toHaveBeenCalled();
        expect(mocks.random).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();

        expect(mocks.itemTableList).toHaveBeenLastCalledWith([
            expect.objectContaining({
                _serverId: 'online:wy',
                album: 'Fantasy',
                albumId: 'online:wy:album:wy-al-1',
                artistName: 'Jay Chou',
                artists: [
                    expect.objectContaining({ id: 'online:wy:artist:6452', name: 'Jay Chou' }),
                ],
                comment: 'Classic track',
                duration: 245_000,
                genres: [expect.objectContaining({ id: 'mandopop', name: 'mandopop' })],
                id: 'online:wy:12345',
                releaseDate: '2001-09-14',
                trackNumber: 3,
                year: 2001,
            }),
            expect.objectContaining({
                _serverId: 'online:tx',
                album: 'JJ陆',
                albumId: 'online:tx:album:tx-al-2',
                artistName: 'JJ Lin',
                duration: 212_000,
                genres: [expect.objectContaining({ id: 'pop', name: 'pop' })],
                id: 'online:tx:002QQTrack',
                trackNumber: 5,
                year: 2008,
            }),
        ]);

        fireEvent.doubleClick(screen.getByTestId('row-online:wy:12345'));
        expect(mocks.addToQueueByData).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({ id: 'online:wy:12345' }),
                expect.objectContaining({ id: 'online:tx:002QQTrack' }),
            ]),
            Play.NOW,
            'online:wy:12345',
        );
        expect(mocks.addToQueueByFetch).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('play-online:tx:002QQTrack'));
        expect(mocks.addToQueueByData).toHaveBeenLastCalledWith(
            [expect.objectContaining({ id: 'online:tx:002QQTrack' })],
            Play.NOW,
            'online:tx:002QQTrack',
        );
        expect(mocks.addToQueueByFetch).not.toHaveBeenCalled();
    });

    it('deduplicates local and online recommendations with strict local priority', async () => {
        const localSeed = track('seed');
        const localMatch = {
            ...track('local-1', 'Jazz', 110),
            album: 'Local Album',
            artistName: 'Artist A',
            duration: 185_000,
            name: 'Shared Track',
        };
        mocks.similarQueryFn.mockResolvedValue([localMatch]);
        mocks.similarSongs.mockResolvedValue({
            errors: [],
            items: [
                {
                    ...baseBiliTrack,
                    album: 'Online Duplicate Album',
                    artists: ['Artist A'],
                    durationMs: 185_000,
                    id: 'wy-dup',
                    platform: 'wy',
                    title: 'Shared Track',
                },
                {
                    ...baseBiliTrack,
                    album: 'Online Exclusive Album',
                    artists: ['Artist B'],
                    durationMs: 240_000,
                    id: 'wy-unique',
                    platform: 'wy',
                    title: 'Online Unique Track',
                },
            ],
        });

        render(
            <QueryClientProvider client={new QueryClient()}>
                <SimilarSongsList
                    fullScreen
                    song={{ ...localSeed, _serverType: ServerType.SUBSONIC }}
                />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Shared Track')).toBeTruthy();
        expect(await screen.findByText('Online Unique Track')).toBeTruthy();
        expect(screen.getByText('Local Album')).toBeTruthy();
        expect(screen.queryByText('Online Duplicate Album')).toBeNull();
        expect(screen.getByText('Online Exclusive Album')).toBeTruthy();
        expect(screen.getByText('3:05')).toBeTruthy();
        expect(screen.getByText('4:00')).toBeTruthy();

        fireEvent.doubleClick(screen.getByTestId('row-local-1'));
        expect(mocks.addToQueueByData).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({ id: 'local-1' }),
                expect.objectContaining({ id: 'online:wy:wy-unique' }),
            ]),
            Play.NOW,
            'local-1',
        );
        expect(mocks.addToQueueByFetch).not.toHaveBeenCalled();
    });

    it('repairs sparse online tracks missing duration or album metadata cleanly', async () => {
        mocks.similarSongs.mockResolvedValue({
            errors: [],
            items: [
                {
                    ...baseBiliTrack,
                    album: null,
                    albumId: null,
                    artists: ['Sparse Artist'],
                    coverUrl: null,
                    durationMs: null,
                    id: 'wy-sparse',
                    platform: 'wy',
                    title: 'Sparse Song',
                    year: null,
                },
            ],
        });
        mocks.streamingSearch.mockResolvedValue({
            errors: [],
            hasMore: false,
            items: [
                {
                    ...baseBiliTrack,
                    album: 'Repaired Album',
                    albumId: 'repaired-al',
                    artists: ['Sparse Artist'],
                    coverUrl: 'https://p1.music.126.net/repaired.jpg',
                    durationMs: 195_000,
                    id: 'wy-sparse',
                    platform: 'wy',
                    title: 'Sparse Song',
                    year: 2022,
                },
            ],
            page: 1,
        });
        mocks.metadataEnrich.mockResolvedValue({
            albumName: 'Repaired Album',
            artists: ['Sparse Artist'],
            description: null,
            discNumber: null,
            fieldSources: {},
            fromCache: false,
            genres: ['Indie'],
            imageUrl: 'https://p1.music.126.net/repaired.jpg',
            mbzId: null,
            platformIds: {},
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: null,
            trackNumber: 2,
            trackNumbers: {},
            year: 2022,
        });

        const song = {
            ...streamingTrackToSong(baseBiliTrack),
            _serverId: 'online:wy',
            id: 'online:wy:seed',
        };
        render(
            <QueryClientProvider client={new QueryClient()}>
                <SimilarSongsList fullScreen song={song} />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('3:15')).toBeTruthy();
        expect(screen.getByText('Repaired Album')).toBeTruthy();
        expect(screen.getByText('Sparse Artist')).toBeTruthy();
        expect(screen.queryByText('0:00')).toBeNull();
    });

    it('renders FullScreenSimilarSongs for the active online player song', async () => {
        mocks.playerSong.mockReturnValue({
            ...streamingTrackToSong(baseBiliTrack),
            _serverId: 'online:tx',
            id: 'online:tx:00seed',
            name: 'Active QQ Song',
        });
        mocks.similarSongs.mockResolvedValue({
            errors: [],
            items: [
                {
                    ...baseBiliTrack,
                    album: 'Seven',
                    artists: ['Jay Chou'],
                    durationMs: 258_000,
                    id: '00rel',
                    platform: 'tx',
                    title: 'Fullscreen Related Track',
                },
            ],
        });

        render(
            <QueryClientProvider client={new QueryClient()}>
                <FullScreenSimilarSongs />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Fullscreen Related Track')).toBeTruthy();
        expect(screen.getByText('4:18')).toBeTruthy();
        expect(screen.getByText('Seven')).toBeTruthy();
        expect(screen.getByTestId('table-list').getAttribute('data-active-row-id')).toBe(
            'online:tx:00seed',
        );
        expect(mocks.similarQueryFn).not.toHaveBeenCalled();
    });

    it('fetches similar videos through streaming similarSongs for bilibili songs', async () => {
        mocks.similarSongs.mockResolvedValue({
            errors: [],
            items: [
                {
                    ...baseBiliTrack,
                    coverUrl: 'https://i0.hdslb.com/bfs/archive/rel1.jpg',
                    id: 'BV1rel1',
                    title: 'Related One',
                },
                {
                    ...baseBiliTrack,
                    coverUrl: 'https://i0.hdslb.com/bfs/archive/rel2.jpg',
                    id: 'BV1rel2',
                    title: 'Related Two',
                },
            ],
        });

        const song = streamingTrackToSong(baseBiliTrack);
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <SimilarSongsList count={1} song={song} />
            </QueryClientProvider>,
        );

        await waitFor(() => {
            expect(screen.getByText('Related One')).toBeTruthy();
        });
        expect(mocks.similarSongs).toHaveBeenCalledWith(
            expect.objectContaining({ platform: 'bili', trackId: 'BV1seed' }),
        );
        expect(mocks.similarQueryFn).not.toHaveBeenCalled();
        expect(screen.queryByText('Related Two')).toBeNull();
        expect(mocks.itemTableList).toHaveBeenCalledWith([
            expect.objectContaining({
                _serverId: 'online:bili',
                id: 'bili:BV1rel1',
                name: 'Related One',
            }),
        ]);
    });
});

function renderRelated(type = ServerType.LOCAL) {
    render(
        <QueryClientProvider client={new QueryClient()}>
            <SimilarSongsList count={1} fullScreen song={{ ...track('seed'), _serverType: type }} />
        </QueryClientProvider>,
    );
}

function track(id: string, genre = 'Jazz', bpm = 110): QueueSong {
    return {
        ...streamingTrackToSong(baseBiliTrack),
        _serverId: 'library',
        _serverType: ServerType.LOCAL,
        _uniqueId: id,
        albumArtists: [],
        albumId: id,
        artistName: id,
        artists: [],
        bpm,
        genres: [
            {
                _itemType: LibraryItem.GENRE,
                _serverId: 'library',
                _serverType: ServerType.LOCAL,
                albumCount: null,
                id: genre,
                imageId: null,
                imageUrl: null,
                name: genre,
                songCount: null,
            },
        ],
        id,
        name: id,
    };
}

describe('local style recommendations', () => {
    afterEach(() => {
        cleanup();
        vi.resetAllMocks();
        mocks.features.mockResolvedValue(new Map());
        mocks.similarSongs.mockResolvedValue({ errors: [], items: [] });
        mocks.sourceStatus.mockResolvedValue(undefined);
    });

    it.each(['empty', 'failed', 'invalid'])(
        'ranks library tracks when the server response is %s',
        async (state) => {
            if (state === 'empty') mocks.similarQueryFn.mockResolvedValue([]);
            else if (state === 'invalid') mocks.similarQueryFn.mockResolvedValue([track('seed')]);
            else mocks.similarQueryFn.mockRejectedValue(new Error('Unavailable'));
            mocks.random.mockResolvedValue({
                items: [track('slower', 'Jazz', 70), track('match', 'JAZZ', 111)],
            });
            renderRelated(ServerType.SUBSONIC);
            expect(await screen.findByText('match')).toBeTruthy();
            expect(screen.queryByText('slower')).toBeNull();
            expect(mocks.random.mock.calls[1][0].queryKey[1].query).toMatchObject({
                genre: { id: 'Jazz', name: 'Jazz' },
                musicFolderId: ['folder'],
            });
        },
    );

    it('keeps server results without fetching a library sample', async () => {
        mocks.similarQueryFn.mockResolvedValue([track('weaker', 'Rock'), track('server result')]);
        renderRelated(ServerType.JELLYFIN);
        expect(await screen.findByText('server result')).toBeTruthy();
        expect(mocks.random).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it('prioritizes metadata match over audio-only mismatch and caches one feature batch per request', async () => {
        const seed = {
            bpm: 0,
            chroma: [0, 1],
            confidence: 0,
            dynamics: 0,
            energy: 0,
            rhythm: [1, 0],
            timbre: [1, 0],
        };
        mocks.similarSongs.mockResolvedValue({ errors: [], items: [] });
        mocks.features.mockImplementation(
            async () =>
                new Map([
                    ['close', seed],
                    ['distant', { ...seed, timbre: [0, 1] }],
                    ['seed', seed],
                ]),
        );
        const genreMatch = track('distant', 'Jazz', 110);
        const audioOnly = track('close', 'Rock', 70);
        mocks.random.mockResolvedValue({ items: [genreMatch, { ...audioOnly, genres: [] }] });
        mocks.list.mockResolvedValue({ items: [audioOnly] });
        renderRelated();
        expect(await screen.findByText('distant')).toBeTruthy();
        expect(mocks.list.mock.calls[0][0].queryKey[1].query).toMatchObject({
            genreIds: ['Jazz'],
            musicFolderId: ['folder'],
        });
        expect(mocks.features).toHaveBeenCalledWith([track('seed'), genreMatch, audioOnly]);
        expect(mocks.waitForSeed).not.toHaveBeenCalled();
        mocks.features.mockResolvedValueOnce(
            new Map([
                ['close', seed],
                ['distant', { ...seed, timbre: [0, 1] }],
            ]),
        );
        mocks.waitForSeed.mockResolvedValueOnce(seed);
        const ranked = await runAutoDjSongs({
            allowDuplicates: false,
            currentSong: track('seed'),
            itemCount: 5,
            musicFolderId: undefined,
            onlySimilar: true,
            queryClient: new QueryClient(),
            queueSongIdSet: new Set<string>(),
            serverId: 'library',
            songStrategy: 'similar',
        });
        expect(mocks.waitForSeed).toHaveBeenCalledWith(track('seed'));
        expect(ranked.map((s) => s.id)).toEqual(['distant', 'close']);
        expect(mocks.features).toHaveBeenCalledTimes(2);
        expect(mocks.similarQueryFn).not.toHaveBeenCalled();
    });

    it('appends playable online similar tracks in Auto DJ when a source is active', async () => {
        mocks.random.mockResolvedValue({ items: [] });
        mocks.list.mockResolvedValue({ items: [] });
        mocks.similarSongs.mockResolvedValue({
            errors: [],
            items: [
                {
                    ...baseBiliTrack,
                    artists: ['Artist A'],
                    id: 'wy-1',
                    platform: 'wy',
                    title: 'Playable WY',
                },
                {
                    ...baseBiliTrack,
                    artists: ['Artist B'],
                    id: 'kw-1',
                    platform: 'kw',
                    title: 'Unplayable KW',
                },
            ],
        });
        mocks.sourceStatus.mockResolvedValue({
            activeId: 'lx1',
            error: null,
            initialized: true,
            name: 'LX',
            sources: { wy: ['320k'] },
            version: '1',
        });
        const ranked = await runAutoDjSongs({
            allowDuplicates: false,
            currentSong: track('seed'),
            itemCount: 5,
            musicFolderId: undefined,
            onlySimilar: true,
            queryClient: new QueryClient(),
            queueSongIdSet: new Set<string>(),
            serverId: 'library',
            songStrategy: 'similar',
        });
        expect(ranked.map((s) => s.id)).toEqual(['online:wy:wy-1']);
    });

    it('uses local neighbors for Auto DJ songs and distinct albums, respecting queue exclusions', async () => {
        const args = {
            allowDuplicates: false,
            currentSong: track('seed'),
            itemCount: 5,
            musicFolderId: undefined,
            onlySimilar: true,
            queryClient: new QueryClient(),
            serverId: 'library',
        };
        mocks.random.mockResolvedValue({
            items: [
                track('seed'),
                track('queued'),
                track('unrelated', 'Rock', 180),
                { ...track('other'), _serverId: 'other-library' },
                { ...track('missing'), missing: true },
                track('second', 'Jazz', 90),
                track('best'),
                track('best'),
                { ...track('third', 'Jazz', 100), albumId: 'best' },
            ],
        });
        mocks.list.mockRejectedValue(new Error('Genre unavailable'));
        const songs = await runAutoDjSongs({
            ...args,
            queueSongIdSet: new Set(['queued']),
            songStrategy: 'similar',
        });
        // auto_dj enforces maxPerAlbum=1, so 'third' (same album as 'best') is excluded.
        expect(songs.map(({ id }) => id)).toEqual(['best', 'second']);
        const albums = await runAutoDjAlbumIds({
            ...args,
            albumStrategy: 'similar',
            queueAlbumIdSet: new Set(['queued']),
        });
        expect(albums).toEqual(['best', 'second']);
        expect(mocks.similarQueryFn).not.toHaveBeenCalled();
    });

    it('does not fill strict recommendations with unrelated music or query another library', async () => {
        const args = {
            allowDuplicates: false,
            currentSong: track('seed'),
            itemCount: 5,
            musicFolderId: undefined,
            onlySimilar: true,
            queryClient: new QueryClient(),
            queueSongIdSet: new Set<string>(),
            serverId: 'library',
            songStrategy: 'similar' as const,
        };
        expect(await runAutoDjSongs({ ...args, serverId: 'other' })).toEqual([]);
        expect(mocks.random).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();
        const unrelated = track('unrelated', 'Rock', 180);
        mocks.random.mockResolvedValue({ items: [unrelated] });
        mocks.list.mockResolvedValue({ items: [] });
        expect(await runAutoDjSongs(args)).toEqual([]);
        expect(await runAutoDjSongs({ ...args, onlySimilar: false })).toEqual([unrelated]);
    });
});

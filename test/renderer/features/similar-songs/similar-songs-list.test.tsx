// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    biliRelated: vi.fn(),
    features: vi.fn(async () => new Map()),
    itemTableList: vi.fn(),
    list: vi.fn(),
    random: vi.fn(),
    seed: vi.fn(),
    similarQueryFn: vi.fn(),
    waitForSeed: vi.fn(),
}));

vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    readSongFeatures: mocks.features,
    useSongFeatures: mocks.seed,
    waitForSongFeatures: mocks.waitForSeed,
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
            streaming: {
                biliRelated: mocks.biliRelated,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
    isDesktop: () => true,
}));
vi.mock('/@/renderer/store', () => ({
    getServerById: () => ({ musicFolderId: ['folder'] }),
    useListSettings: () => ({ table: { columns: [] } }),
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
    ItemTableList: ({ data }: { data: Array<{ id: string; name: string }> }) => {
        mocks.itemTableList(data);
        return (
            <div data-testid="table-list">
                {data.map((item) => (
                    <span key={item.id}>{item.name}</span>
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
}));
vi.mock('/@/renderer/features/albums/api/album-api', () => ({ albumQueries: {} }));

import { runAutoDjAlbumIds } from '/@/renderer/features/player/auto-dj/auto-dj-albums';
import { runAutoDjSongs } from '/@/renderer/features/player/auto-dj/auto-dj-songs';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { SimilarSongsList } from '/@/renderer/features/similar-songs/components/similar-songs-list';
import { StreamingTrack } from '/@/shared/backend/streaming';
import { LibraryItem, type QueueSong, ServerType } from '/@/shared/types/domain-types';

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
        mocks.random.mockReset();
        mocks.list.mockReset();
        mocks.biliRelated.mockReset();
        mocks.itemTableList.mockReset();
        mocks.similarQueryFn.mockReset();
    });

    it('does not send other online platforms to Bilibili or the library', async () => {
        const song = { ...streamingTrackToSong(baseBiliTrack), _serverId: 'online:other' };
        render(
            <QueryClientProvider client={new QueryClient()}>
                <SimilarSongsList fullScreen song={song} />
            </QueryClientProvider>,
        );
        expect(screen.getByTestId('table-list')).toBeTruthy();
        expect(mocks.biliRelated).not.toHaveBeenCalled();
        expect(mocks.similarQueryFn).not.toHaveBeenCalled();
        expect(mocks.random).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it('fetches bilibili related videos for online bilibili songs', async () => {
        mocks.biliRelated.mockResolvedValue([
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
        ]);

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
        expect(mocks.biliRelated).toHaveBeenCalledWith('BV1seed');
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

    it('reranks local samples and Auto DJ with a single cached feature batch per request', async () => {
        const seed = {
            bpm: 0,
            chroma: [0, 1],
            confidence: 0,
            dynamics: 0,
            energy: 0,
            rhythm: [1, 0],
            timbre: [1, 0],
        };
        mocks.features.mockImplementation(
            async () =>
                new Map([
                    ['close', seed],
                    ['distant', { ...seed, timbre: [0, 1] }],
                    ['seed', seed],
                ]),
        );
        const close = track('close', 'Rock', 70);
        mocks.random.mockResolvedValue({ items: [track('distant'), { ...close, genres: [] }] });
        mocks.list.mockResolvedValue({ items: [close] });
        renderRelated();
        expect(await screen.findByText('close')).toBeTruthy();
        expect(mocks.list.mock.calls[0][0].queryKey[1].query).toMatchObject({
            genreIds: ['Jazz'],
            musicFolderId: ['folder'],
        });
        expect(mocks.features).toHaveBeenCalledWith([track('seed'), track('distant'), close]);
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
        expect(ranked).toEqual([close]);
        expect(mocks.features).toHaveBeenCalledTimes(2);
        expect(mocks.similarQueryFn).not.toHaveBeenCalled();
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
        expect(songs.map(({ id }) => id)).toEqual(['best', 'third', 'second']);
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

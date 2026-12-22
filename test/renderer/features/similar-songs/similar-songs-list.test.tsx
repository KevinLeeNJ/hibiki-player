// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    biliRelated: vi.fn(),
    itemTableList: vi.fn(),
    similarQueryFn: vi.fn(),
}));

vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        similar: (args: { options?: { enabled?: boolean } }) => ({
            enabled: args.options?.enabled ?? true,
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

import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { SimilarSongsList } from '/@/renderer/features/similar-songs/components/similar-songs-list';
import { StreamingTrack } from '/@/shared/backend/streaming';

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
        mocks.biliRelated.mockReset();
        mocks.itemTableList.mockReset();
        mocks.similarQueryFn.mockReset();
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

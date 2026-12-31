import type { Album } from '/@/shared/types/domain-types';

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { useAlbumStreamingCompletion } from '/@/renderer/features/albums/hooks/use-album-streaming-completion';

const streaming = vi.hoisted(() => ({ albumDetail: vi.fn(), search: vi.fn() }));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ hostBridge: { streaming } }),
}));
vi.mock('/@/renderer/store', () => ({
    useLastfmApiKey: () => '',
    useOnlineSearchSettings: () => ({ enabled: true, platforms: ['wy'] }),
}));

const album = {
    albumArtistName: 'Fixture Artist',
    id: 'local-1',
    name: 'Shared Title',
    songs: [{ id: 'one', name: 'First', trackNumber: 1 }],
} as Album;
const suggestion = {
    album: album.name,
    artists: ['Someone Else'],
    durationMs: 80000,
    id: 'second',
    platform: 'wy',
    title: 'Unrelated',
    trackNumber: 2,
};
afterEach(cleanup);

function renderCompletion() {
    const client = new QueryClient();
    const view = renderHook(
        (enabled) => useAlbumStreamingCompletion(album, { wy: 'id' }, enabled),
        {
            initialProps: true,
            wrapper: ({ children }: { children: ReactNode }) => (
                <QueryClientProvider client={client}>{children}</QueryClientProvider>
            ),
        },
    );
    return { client, ...view };
}

it('rejects a same-title album by a different artist even when enrichment suggests its ID', async () => {
    streaming.albumDetail.mockResolvedValue({
        album: { artists: suggestion.artists, name: album.name },
        songs: [suggestion],
    });
    streaming.search.mockResolvedValue({
        items: [{ ...suggestion, artists: ['Fixture Artist Tribute'] }],
    });
    const { client, result } = renderCompletion();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(result.current).toEqual(album.songs);
    expect(client.getQueryCache().getAll()[0].state.data).toEqual([]);
});

it('keeps guest tracks on a confirmed album and ignores cached additions when disabled', async () => {
    streaming.albumDetail.mockResolvedValue({
        album: { artists: ['Fixture Artist'], name: 'SHARED TITLE' },
        songs: [suggestion],
    });
    const { rerender, result } = renderCompletion();
    await waitFor(() => expect(result.current).toHaveLength(2));
    rerender(false);
    expect(result.current).toEqual(album.songs);
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { queryKeys } from '/@/renderer/api/query-keys';
import { useArtistImage } from '/@/renderer/features/artists/mutations/use-artist-image';

const controller = vi.hoisted(() => ({
    deleteArtistImage: vi.fn().mockResolvedValue(true),
    uploadArtistImage: vi.fn().mockResolvedValue(true),
}));
vi.mock('/@/renderer/api', () => ({ api: { controller } }));
afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

it.each(['uploadArtistImage', 'deleteArtistImage'] as const)(
    'invalidates only matching cached artist entries after %s',
    async (method) => {
        const client = new QueryClient();
        const query = { id: 'artist' };
        const keys = queryKeys.albumArtists;
        const entries = [
            keys.list('server'),
            keys.detail('server', query),
            keys.info('server', query),
        ];
        const other = keys.detail('other', query);
        for (const key of [...entries, other]) client.setQueryData(key, true);
        const { result } = renderHook(useArtistImage, {
            wrapper: ({ children }) => (
                <QueryClientProvider client={client}>{children}</QueryClientProvider>
            ),
        });
        const args = {
            apiClientProps: { serverId: 'server' },
            query,
            ...(method === 'uploadArtistImage' ? { body: { image: new Uint8Array([1]) } } : {}),
        };
        await act(async () => {
            await result.current.mutateAsync(args);
        });
        expect(controller[method]).toHaveBeenCalledExactlyOnceWith(args);
        for (const key of entries) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
        expect(client.getQueryState(other)?.isInvalidated).toBe(false);
        client.clear();
    },
);

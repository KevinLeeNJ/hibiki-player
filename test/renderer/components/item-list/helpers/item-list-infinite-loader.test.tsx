// @vitest-environment jsdom
import type { ReactNode } from 'react';

import {
    QueryClient,
    QueryClientProvider,
    type UseSuspenseQueryOptions,
} from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { queryKeys } from '/@/renderer/api/query-keys';
import { useItemListInfiniteLoader } from '/@/renderer/components/item-list/helpers/item-list-infinite-loader';
import { LibraryItem } from '/@/shared/types/domain-types';

vi.mock('/@/renderer/context/list-context', () => ({
    useListContext: () => ({ setItemCount: vi.fn() }),
}));

vi.mock('/@/renderer/events/event-emitter', () => ({
    eventEmitter: { off: vi.fn(), on: vi.fn() },
}));

function makeWrapper(client: QueryClient) {
    return ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
            <Suspense fallback={null}>{children}</Suspense>
        </QueryClientProvider>
    );
}

afterEach(() => {
    cleanup();
});

describe('useItemListInfiniteLoader', () => {
    it('preserves cached dataMap across remounts without wiping or refetching', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const query = { sortBy: 'name', sortOrder: 'ASC' };
        const countKey = queryKeys.albums.count('srv-1', { ...query, limit: 100 });
        client.setQueryData(countKey, 2);

        const listQueryFn = vi.fn().mockResolvedValue({
            items: [
                { id: 'alb-1', name: 'Album 1' },
                { id: 'alb-2', name: 'Album 2' },
            ],
            startIndex: 0,
            totalRecordCount: 2,
        });

        const props = {
            eventKey: 'album',
            itemsPerPage: 100,
            itemType: LibraryItem.ALBUM,
            listCountQuery: {
                queryFn: async () => 2,
                queryKey: countKey,
                staleTime: Infinity,
            } as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>,
            listQueryFn,
            query,
            serverId: 'srv-1',
        };

        const wrapper = makeWrapper(client);
        const first = renderHook(() => useItemListInfiniteLoader(props), { wrapper });

        await waitFor(() => {
            expect(first.result.current.loadedItems).toHaveLength(2);
        });
        expect(listQueryFn).toHaveBeenCalledTimes(1);

        first.unmount();

        const second = renderHook(() => useItemListInfiniteLoader(props), { wrapper });
        expect(second.result.current.loadedItems).toHaveLength(2);
        expect((second.result.current.getItem(0) as { name: string })?.name).toBe('Album 1');
        expect(listQueryFn).toHaveBeenCalledTimes(1);
    });

    it('hydrates page 0 synchronously when already cached by getOptimizedListCount', () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const query = { sortBy: 'name', sortOrder: 'ASC' };
        const countKey = queryKeys.albums.count('srv-1', { ...query, limit: 100 });
        const page0Key = queryKeys.albums.list('srv-1', { ...query, limit: 100, startIndex: 0 });

        client.setQueryData(countKey, 1);
        client.setQueryData(page0Key, {
            items: [{ id: 'alb-cached', name: 'Cached Album' }],
            startIndex: 0,
            totalRecordCount: 1,
        });

        const listQueryFn = vi.fn();

        const { result } = renderHook(
            () =>
                useItemListInfiniteLoader({
                    eventKey: 'album',
                    itemsPerPage: 100,
                    itemType: LibraryItem.ALBUM,
                    listCountQuery: {
                        queryFn: async () => 1,
                        queryKey: countKey,
                        staleTime: Infinity,
                    } as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>,
                    listQueryFn,
                    query,
                    serverId: 'srv-1',
                }),
            { wrapper: makeWrapper(client) },
        );

        expect(result.current.loadedItems).toHaveLength(1);
        expect((result.current.getItem(0) as { name: string })?.name).toBe('Cached Album');
        expect(listQueryFn).not.toHaveBeenCalled();
    });

    it('replaces stale rows after an edit even if the number of items stays the same', async () => {
        const client = new QueryClient();
        const query = { sortBy: 'name' };
        const countKey = queryKeys.genres.count('srv-1', query);
        const key = queryKeys.genres.list('srv-1', { ...query, limit: 100, startIndex: 0 });
        client.setQueryData(countKey, 1);
        client.setQueryData(key, { items: [{ id: 'jazz' }] });
        const listQueryFn = vi.fn();
        const mount = () =>
            renderHook(
                () =>
                    useItemListInfiniteLoader({
                        eventKey: 'genre',
                        itemsPerPage: 100,
                        itemType: LibraryItem.GENRE,
                        listCountQuery: {
                            queryFn: async () => 1,
                            queryKey: countKey,
                            staleTime: Infinity,
                        },
                        listQueryFn,
                        query,
                        serverId: 'srv-1',
                    }),
                { wrapper: makeWrapper(client) },
            );

        const first = mount();
        expect(first.result.current.getItemIndex('jazz')).toBe(0);
        first.unmount();
        await client.invalidateQueries({ queryKey: queryKeys.genres.root('srv-1') });
        const updatedAt = Date.now() + 1;
        client.setQueryData(key, { items: [{ id: 'rock' }] });
        client.setQueryData(countKey, 1, { updatedAt });

        const { result } = mount();
        await waitFor(() => expect(result.current.getItemIndex('rock')).toBe(0));
        expect(result.current.getItemIndex('jazz')).toBeUndefined();
        expect(result.current.getLoadedItems()).toEqual([{ id: 'rock' }]);
        client.setQueryData(key, { items: [{ id: 'folk' }, { id: 'jazz' }] });
        client.setQueryData(countKey, 2, { updatedAt: updatedAt + 1000 });
        await waitFor(() => expect(result.current.getItemIndex('jazz')).toBe(1));
        expect(result.current.itemCount).toBe(2);
        expect(result.current.getItemIndex('rock')).toBeUndefined();
        expect(listQueryFn).not.toHaveBeenCalled();
    });

    it('fetches new query data when filter query changes', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const initialQuery = { sortBy: 'name', sortOrder: 'ASC' };
        const nextQuery = { sortBy: 'year', sortOrder: 'DESC' };
        const countKeyA = queryKeys.albums.count('srv-1', { ...initialQuery, limit: 100 });
        const countKeyB = queryKeys.albums.count('srv-1', { ...nextQuery, limit: 100 });
        client.setQueryData(countKeyA, 1);
        client.setQueryData(countKeyB, 1);

        const listQueryFn = vi
            .fn()
            .mockResolvedValueOnce({
                items: [{ id: 'alb-a', name: 'Alpha' }],
                startIndex: 0,
                totalRecordCount: 1,
            })
            .mockResolvedValueOnce({
                items: [{ id: 'alb-b', name: 'Beta' }],
                startIndex: 0,
                totalRecordCount: 1,
            });

        const wrapper = makeWrapper(client);
        const { rerender, result } = renderHook(
            ({ cKey, q }) =>
                useItemListInfiniteLoader({
                    eventKey: 'album',
                    itemsPerPage: 100,
                    itemType: LibraryItem.ALBUM,
                    listCountQuery: {
                        queryFn: async () => 1,
                        queryKey: cKey,
                        staleTime: Infinity,
                    } as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>,
                    listQueryFn,
                    query: q,
                    serverId: 'srv-1',
                }),
            { initialProps: { cKey: countKeyA, q: initialQuery }, wrapper },
        );

        await waitFor(() => {
            expect((result.current.getItem(0) as { name: string })?.name).toBe('Alpha');
        });

        rerender({ cKey: countKeyB, q: nextQuery });

        await waitFor(() => {
            expect((result.current.getItem(0) as { name: string })?.name).toBe('Beta');
        });
        expect(listQueryFn).toHaveBeenCalledTimes(2);
    });
});

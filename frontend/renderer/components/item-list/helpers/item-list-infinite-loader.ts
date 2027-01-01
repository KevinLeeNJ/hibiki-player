import {
    useMutation,
    useQuery,
    useQueryClient,
    useSuspenseQuery,
    UseSuspenseQueryOptions,
} from '@tanstack/react-query';
import throttle from 'lodash/throttle';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { queryKeys } from '/@/renderer/api/query-keys';
import { useListContext } from '/@/renderer/context/list-context';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import { UserFavoriteEventPayload, UserRatingEventPayload } from '/@/renderer/events/events';
import { getListRefreshMutationKey } from '/@/renderer/features/shared/components/list-refresh-button';
import { LibraryItem, SortKeyRandom } from '/@/shared/types/domain-types';

type InfiniteLoaderCacheData = {
    dataMap: Map<number, unknown>;
    idToIndexMap: Map<string, number>;
    pagesLoaded: Record<string, boolean>;
    version: number;
};

interface UseItemListInfiniteLoaderProps {
    eventKey: string;
    fetchThreshold?: number;
    itemsPerPage: number;
    itemType: LibraryItem;
    listCountQuery: UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;
    listQueryFn: (args: { apiClientProps: any; query: any }) => Promise<{ items: unknown[] }>;
    query: Record<string, any>;
    serverId: string;
}

export function getListQueryKeyName(itemType: LibraryItem) {
    switch (itemType) {
        case LibraryItem.ALBUM:
            return 'albums';
        case LibraryItem.ALBUM_ARTIST:
            return 'albumArtists';
        case LibraryItem.ARTIST:
            return 'artists';
        case LibraryItem.GENRE:
            return 'genres';
        case LibraryItem.PLAYLIST:
            return 'playlists';
        case LibraryItem.SONG:
            return 'songs';
        default:
            return 'albums';
    }
}

const LIST_PAGE_STALE_TIME_MS = 1000 * 60 * 5;
const LIST_PAGE_GC_TIME_MS = 1000 * 60 * 30;

function createDataFromPage(
    items: unknown[],
    startIndex: number,
    pageNumber: number,
    version = 1,
): InfiniteLoaderCacheData {
    const dataMap = new Map<number, unknown>();
    const idToIndexMap = new Map<string, number>();

    items.forEach((item, offset) => {
        const index = startIndex + offset;
        dataMap.set(index, item);
        if (item && typeof item === 'object' && 'id' in item) {
            idToIndexMap.set(String((item as { id: unknown }).id), index);
        }
    });

    return {
        dataMap,
        idToIndexMap,
        pagesLoaded: { [pageNumber]: true },
        version,
    };
}

function getInitialData(): InfiniteLoaderCacheData {
    return {
        dataMap: new Map(),
        idToIndexMap: new Map(),
        pagesLoaded: {},
        version: 0,
    };
}

function getMaxLoadedPage(pagesLoaded: Record<string, boolean>): number {
    let maxPage = -1;
    for (const key of Object.keys(pagesLoaded)) {
        if (!pagesLoaded[key]) continue;
        const page = Number(key);
        if (Number.isFinite(page) && page > maxPage) {
            maxPage = page;
        }
    }
    return maxPage;
}

export const infiniteLoaderDataQueryKey = (
    serverId: string,
    itemType: LibraryItem,
    query?: Record<string, any>,
) => {
    if (query) {
        return [serverId, 'item-list-infinite-loader', itemType, query];
    }

    return [serverId, 'item-list-infinite-loader', itemType];
};

export const useItemListInfiniteLoader = ({
    eventKey,
    fetchThreshold = 0.5,
    itemsPerPage = 100,
    itemType,
    listCountQuery,
    listQueryFn,
    query = {},
    serverId,
}: UseItemListInfiniteLoaderProps) => {
    const queryClient = useQueryClient();
    const lastFetchedPageRef = useRef<number>(-1);
    const currentVisibleRangeRef = useRef<null | { startIndex: number; stopIndex: number }>(null);
    const refetchPromiseRef = useRef<null | Promise<void>>(null);
    const previousDataQueryKeyRef = useRef<string>('');
    const inFlightPagesRef = useRef<Set<number>>(new Set());

    const { data: totalItemCount, dataUpdatedAt: countUpdatedAt } = useSuspenseQuery<
        number,
        any,
        number,
        any
    >(listCountQuery);

    const { setItemCount } = useListContext();

    useEffect(() => {
        if (totalItemCount == null || !setItemCount) {
            return;
        }

        setItemCount(totalItemCount);
    }, [setItemCount, totalItemCount]);

    const dataQueryKey = useMemo(
        () => infiniteLoaderDataQueryKey(serverId, itemType, query),
        [serverId, itemType, query],
    );

    const isRandomSort = query?.sortBy === SortKeyRandom;

    const page0QueryKey = useMemo(
        () =>
            queryKeys[getListQueryKeyName(itemType)].list(serverId, {
                limit: itemsPerPage,
                startIndex: 0,
                ...query,
            }),
        [itemType, itemsPerPage, query, serverId],
    );

    const fetchPage = useCallback(
        async (pageNumber: number) => {
            if (inFlightPagesRef.current.has(pageNumber)) {
                return;
            }
            if (isRandomSort) {
                const existingData =
                    queryClient.getQueryData<InfiniteLoaderCacheData>(dataQueryKey);
                if (existingData?.pagesLoaded?.[pageNumber]) {
                    lastFetchedPageRef.current = Math.max(lastFetchedPageRef.current, pageNumber);
                    return;
                }
            }

            inFlightPagesRef.current.add(pageNumber);
            try {
                const startIndex = pageNumber * itemsPerPage;
                const queryParams = {
                    limit: itemsPerPage,
                    startIndex,
                    ...query,
                };

                const result = await queryClient.fetchQuery({
                    gcTime: isRandomSort ? 1000 * 60 * 10 : LIST_PAGE_GC_TIME_MS,
                    queryFn: async ({ signal }) => {
                        const result = await listQueryFn({
                            apiClientProps: { serverId, signal },
                            query: queryParams,
                        });

                        return result;
                    },
                    queryKey: queryKeys[getListQueryKeyName(itemType)].list(serverId, queryParams),
                    staleTime: isRandomSort ? 1000 * 60 * 10 : LIST_PAGE_STALE_TIME_MS,
                });

                // Update the query data with the fetched page
                queryClient.setQueryData(dataQueryKey, (oldData: InfiniteLoaderCacheData) => {
                    const base = oldData ?? getInitialData();
                    const nextDataMap = new Map(base.dataMap);
                    const nextIdToIndexMap = new Map(base.idToIndexMap);

                    result.items.forEach((item, offset) => {
                        const index = startIndex + offset;
                        nextDataMap.set(index, item);
                        if (item && typeof item === 'object' && 'id' in (item as any)) {
                            const id = String((item as any).id);
                            nextIdToIndexMap.set(id, index);
                        }
                    });

                    return {
                        dataMap: nextDataMap,
                        idToIndexMap: nextIdToIndexMap,
                        pagesLoaded: { ...base.pagesLoaded, [pageNumber]: true },
                        version: base.version + 1,
                    };
                });

                // Track the last fetched page
                lastFetchedPageRef.current = Math.max(lastFetchedPageRef.current, pageNumber);
            } finally {
                inFlightPagesRef.current.delete(pageNumber);
            }
        },
        [
            itemsPerPage,
            query,
            queryClient,
            serverId,
            dataQueryKey,
            listQueryFn,
            itemType,
            isRandomSort,
        ],
    );

    const firstPage = useCallback(
        (version = 1) => {
            const page = queryClient.getQueryState<{ items: unknown[] }>(page0QueryKey);
            if (page?.isInvalidated || !page?.data?.items?.length) return getInitialData();
            return createDataFromPage(page.data.items, 0, 0, version);
        },
        [page0QueryKey, queryClient],
    );

    const { data } = useQuery<InfiniteLoaderCacheData>({
        enabled: false,
        gcTime: LIST_PAGE_GC_TIME_MS,
        initialData: () => firstPage(),
        queryFn: getInitialData,
        queryKey: dataQueryKey,
        staleTime: Infinity,
    });

    // The index is derived from the list. A refreshed count can also mean changed rows.
    useEffect(() => {
        const revision = JSON.stringify([dataQueryKey, countUpdatedAt, itemsPerPage]);
        if (previousDataQueryKeyRef.current === revision) return;
        previousDataQueryKeyRef.current = revision;

        const cached = queryClient.getQueryState<InfiniteLoaderCacheData>(dataQueryKey);
        if (
            cached?.data?.dataMap.size &&
            !cached.isInvalidated &&
            cached.dataUpdatedAt >= countUpdatedAt
        ) {
            lastFetchedPageRef.current = getMaxLoadedPage(cached.data.pagesLoaded);
            return;
        }

        const initial = firstPage((cached?.data?.version ?? 0) + 1);
        queryClient.setQueryData(dataQueryKey, initial);
        lastFetchedPageRef.current = getMaxLoadedPage(initial.pagesLoaded);
        const start = currentVisibleRangeRef.current?.startIndex ?? 0;
        const page = start < totalItemCount ? Math.floor(start / itemsPerPage) : 0;
        if (initial.pagesLoaded[page] || totalItemCount === 0) return;

        const request = fetchPage(page);
        refetchPromiseRef.current = request;
        const done = () => {
            if (refetchPromiseRef.current === request) refetchPromiseRef.current = null;
        };
        request.then(done, done);
    }, [
        countUpdatedAt,
        dataQueryKey,
        fetchPage,
        firstPage,
        itemsPerPage,
        queryClient,
        totalItemCount,
    ]);

    if (refetchPromiseRef.current) throw refetchPromiseRef.current;

    const onRangeChangedBase = useCallback(
        async (range: { startIndex: number; stopIndex: number }) => {
            // Track the current visible range
            currentVisibleRangeRef.current = range;

            const pageNumber = Math.floor(range.startIndex / itemsPerPage);

            const currentData = queryClient.getQueryData<{
                dataMap: Map<number, unknown>;
                pagesLoaded: Record<string, boolean>;
            }>(dataQueryKey);

            const startPageBoundary = pageNumber * itemsPerPage;
            const endPageBoundary = (pageNumber + 1) * itemsPerPage;

            const distanceFromStartBoundary = range.startIndex - startPageBoundary;
            const distanceToEndBoundary = endPageBoundary - range.stopIndex;

            const thresholdDistance = Math.floor(itemsPerPage * fetchThreshold);

            const isCurrentPageLoaded = currentData?.pagesLoaded[pageNumber] ?? false;

            // Fetch current page if not loaded
            if (!isCurrentPageLoaded) {
                await fetchPage(pageNumber);
            }

            // If current page is loaded, check if we should prefetch adjacent pages
            if (isCurrentPageLoaded) {
                if (
                    distanceFromStartBoundary <= thresholdDistance &&
                    pageNumber > 0 &&
                    !currentData?.pagesLoaded[pageNumber - 1]
                ) {
                    await fetchPage(pageNumber - 1);
                }

                if (
                    distanceToEndBoundary <= thresholdDistance &&
                    !currentData?.pagesLoaded[pageNumber + 1]
                ) {
                    await fetchPage(pageNumber + 1);
                }
            }
        },
        [itemsPerPage, fetchThreshold, queryClient, dataQueryKey, fetchPage],
    );

    const onRangeChanged = useMemo(
        () =>
            throttle(onRangeChangedBase, 150, {
                leading: true,
                trailing: true,
            }),
        [onRangeChangedBase],
    );

    const refreshMutation = useMutation({
        mutationFn: async (force?: boolean) => {
            // Invalidate only queries belonging to this item list & server
            await queryClient.invalidateQueries({
                queryKey: [serverId, getListQueryKeyName(itemType)],
            });
            await queryClient.invalidateQueries({ queryKey: dataQueryKey });

            // Reset the infinite list data
            const currentData = queryClient.getQueryData<{
                dataMap: Map<number, unknown>;
                pagesLoaded: Record<string, boolean>;
            }>(dataQueryKey);

            if (force || currentData) {
                // Reset data to initial state and clear all loaded pages
                await queryClient.setQueryData(dataQueryKey, (oldData: any) => {
                    if (!oldData) return getInitialData();
                    return {
                        ...oldData,
                        dataMap: new Map(),
                        idToIndexMap: new Map(),
                        pagesLoaded: {},
                        version: (oldData?.version ?? 0) + 1,
                    };
                });
                lastFetchedPageRef.current = -1;
            }

            // Add a delay to make the refresh visually clear
            // await new Promise((resolve) => setTimeout(resolve, 150));

            // Determine which page to refetch based on current visible range
            let pageToFetch = 0;
            if (currentVisibleRangeRef.current) {
                // Calculate the page from the current visible range
                pageToFetch = Math.floor(currentVisibleRangeRef.current.startIndex / itemsPerPage);
            } else if (lastFetchedPageRef.current >= 0) {
                // Fallback to last fetched page if no visible range is tracked
                pageToFetch = lastFetchedPageRef.current;
            }

            // Refetch the current page
            await fetchPage(pageToFetch);

            // Trigger range changed to ensure adjacent pages are prefetched if needed
            const startIndex = pageToFetch * itemsPerPage;
            const stopIndex = Math.min((pageToFetch + 1) * itemsPerPage, totalItemCount);

            await onRangeChangedBase({
                startIndex,
                stopIndex,
            });
        },
        mutationKey: getListRefreshMutationKey(eventKey),
    });

    const refreshMutationRef = useRef(refreshMutation);
    refreshMutationRef.current = refreshMutation;

    const refresh = useCallback(
        async (force?: boolean) => refreshMutationRef.current.mutateAsync(force),
        [],
    );

    const updateItems = useCallback(
        (indexes: number[], value: object) => {
            queryClient.setQueryData(dataQueryKey, (prev: InfiniteLoaderCacheData) => {
                const nextDataMap = new Map(prev.dataMap);

                indexes.forEach((index) => {
                    const existing = nextDataMap.get(index);
                    if (!existing || typeof existing !== 'object') {
                        return;
                    }
                    nextDataMap.set(index, { ...(existing as any), ...(value as any) });
                });

                return {
                    ...prev,
                    dataMap: nextDataMap,
                    version: prev.version + 1,
                };
            });
        },
        [queryClient, dataQueryKey],
    );

    useEffect(() => {
        const handleRefresh = (payload: { key: string }) => {
            if (!eventKey || eventKey !== payload.key) {
                return;
            }

            refreshMutationRef.current.mutate(true);
        };

        eventEmitter.on('ITEM_LIST_REFRESH', handleRefresh);

        return () => {
            eventEmitter.off('ITEM_LIST_REFRESH', handleRefresh);
        };
    }, [eventKey]);

    useEffect(() => {
        const handleFavorite = (payload: UserFavoriteEventPayload) => {
            if (payload.itemType !== itemType || payload.serverId !== serverId) {
                return;
            }

            const dataIndexes = payload.id
                .map((id: string) => (data as any).idToIndexMap?.get(id))
                .filter((idx): idx is number => typeof idx === 'number');

            if (dataIndexes.length === 0) {
                return;
            }

            return updateItems(dataIndexes, { userFavorite: payload.favorite });
        };

        const handleRating = (payload: UserRatingEventPayload) => {
            if (payload.itemType !== itemType || payload.serverId !== serverId) {
                return;
            }

            const dataIndexes = payload.id
                .map((id: string) => (data as any).idToIndexMap?.get(id))
                .filter((idx): idx is number => typeof idx === 'number');

            if (dataIndexes.length === 0) {
                return;
            }

            return updateItems(dataIndexes, { userRating: payload.rating });
        };

        eventEmitter.on('USER_FAVORITE', handleFavorite);
        eventEmitter.on('USER_RATING', handleRating);

        return () => {
            eventEmitter.off('USER_FAVORITE', handleFavorite);
            eventEmitter.off('USER_RATING', handleRating);
        };
    }, [data, eventKey, itemType, serverId, updateItems]);

    const itemCount = totalItemCount ?? 0;

    const getItem = useCallback(
        (index: number) => {
            return (data as any).dataMap?.get(index);
        },
        [data],
    );

    const getItemIndex = useCallback(
        (id: string) => {
            return (data as any).idToIndexMap?.get(id);
        },
        [data],
    );

    const loadedItems = useMemo(() => {
        const map: Map<number, unknown> | undefined = (data as any).dataMap;
        if (!map || map.size === 0) return [];
        return Array.from(map.entries())
            .sort(([a], [b]) => a - b)
            .map(([, v]) => v);
    }, [data]);

    const getLoadedItems = useCallback(() => {
        const cacheData = queryClient.getQueryData<InfiniteLoaderCacheData>(dataQueryKey);
        const map = cacheData?.dataMap;
        if (!map || map.size === 0) return [];
        return Array.from(map.entries())
            .sort(([a], [b]) => a - b)
            .map(([, v]) => v);
    }, [dataQueryKey, queryClient]);

    return {
        dataVersion: (data as any).version ?? 0,
        getItem,
        getItemIndex,
        getLoadedItems,
        itemCount,
        loadedItems,
        onRangeChanged,
        refresh,
        updateItems,
    };
};

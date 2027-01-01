import { infiniteQueryOptions } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import { SearchQuery, SearchResponse } from '/@/shared/types/domain-types';

const SEARCH_PAGE_SIZE = 4;

export const searchQueries = {
    search: (args: QueryHookArgs<SearchQuery>) =>
        endpointOptions(
            args,
            queryKeys.search.list(args.serverId, args.query),
            api.controller.search,
        ),
    section: ({
        enabled,
        searchTerm,
        section,
        serverId,
    }: {
        enabled: boolean;
        searchTerm: string;
        section: keyof SearchResponse;
        serverId: string | undefined;
    }) =>
        infiniteQueryOptions({
            enabled: Boolean(serverId && searchTerm && enabled),
            getNextPageParam: (lastPage: SearchResponse, pages: SearchResponse[]) =>
                lastPage[section].length < SEARCH_PAGE_SIZE
                    ? undefined
                    : pages.length * SEARCH_PAGE_SIZE,
            initialPageParam: 0,
            queryFn: ({ pageParam, signal }) => {
                if (!serverId) throw new Error('serverId required');
                const offset = (pageParam ?? 0) as number;
                return api.controller.search({
                    apiClientProps: { serverId, signal },
                    query: {
                        albumArtistLimit: section === 'albumArtists' ? SEARCH_PAGE_SIZE : 0,
                        albumArtistStartIndex: section === 'albumArtists' ? offset : 0,
                        albumLimit: section === 'albums' ? SEARCH_PAGE_SIZE : 0,
                        albumStartIndex: section === 'albums' ? offset : 0,
                        query: searchTerm,
                        songLimit: section === 'songs' ? SEARCH_PAGE_SIZE : 0,
                        songStartIndex: section === 'songs' ? offset : 0,
                    },
                });
            },
            queryKey: queryKeys.search.infiniteList(serverId ?? '', section, searchTerm),
        }),
};

import { useSuspenseQuery } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { controller } from '/@/renderer/api/controller';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
import { listCountOptions } from '/@/renderer/api/utils-list-count';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import { useCurrentServerId } from '/@/renderer/store';
import {
    GenreListQuery,
    GenreListSort,
    ListCountQuery,
    SortOrder,
} from '/@/shared/types/domain-types';

export const genresQueries = {
    list: (args: QueryHookArgs<GenreListQuery>) =>
        endpointOptions(
            args,
            queryKeys.genres.list(args.serverId, args.query),
            api.controller.getGenreList,
            { gcTime: 1000 * 60 * 60, staleTime: 1000 * 60 * 60 },
        ),
    listCount: (args: QueryHookArgs<ListCountQuery<GenreListQuery>>) =>
        listCountOptions<GenreListQuery>(args, {
            list: controller.getGenreList,
            listKey: queryKeys.genres.list,
            queryKey: queryKeys.genres.count(
                args.serverId,
                Object.keys(args.query).length === 0 ? undefined : args.query,
            ),
        }),
};

export const useGenreList = () => {
    const serverId = useCurrentServerId();

    return useSuspenseQuery({
        ...genresQueries.list({
            query: {
                limit: -1,
                sortBy: GenreListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId,
        }),
        gcTime: Infinity,
        staleTime: Infinity,
    });
};

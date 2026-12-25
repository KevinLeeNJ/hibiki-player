import { queryOptions } from '@tanstack/react-query';

import { QueryHookArgs } from '/@/renderer/lib/react-query';
import { getServerById } from '/@/renderer/store';
import { ListCountQuery, ServerType } from '/@/shared/types/domain-types';

type Endpoint<Q, R> = (args: {
    apiClientProps: { serverId: string; signal: AbortSignal };
    query: Q;
}) => Promise<R>;

interface ListCountSource<Q> {
    count?: Endpoint<ListCountQuery<Q>, number>;
    list: Endpoint<Q, Page>;
    listKey: (serverId: string, query: Q) => readonly unknown[];
    queryKey: readonly unknown[];
}
type Page = { totalRecordCount: null | number };

type PageQuery = { limit?: number; startIndex?: number };

const HOUR = 60 * 60 * 1000;

export function listCountOptions<Q extends PageQuery>(
    { options, query, serverId }: QueryHookArgs<ListCountQuery<Q>>,
    { count, list, listKey, queryKey }: ListCountSource<Q>,
) {
    return queryOptions({
        gcTime: HOUR,
        queryFn: async ({ client, signal }) => {
            const apiClientProps = { serverId, signal };
            const type = getServerById(serverId)?.type;
            const canReusePage =
                type === ServerType.NAVIDROME ||
                type === ServerType.JELLYFIN ||
                type === ServerType.LOCAL;
            if (!canReusePage && count) return count({ apiClientProps, query });

            const requested = query.limit;
            const limit = typeof requested === 'number' && requested > 0 ? requested : 100;
            const firstPage = { ...query, limit: canReusePage ? limit : 1, startIndex: 0 } as Q;
            if (!canReusePage) {
                const result = await list({ apiClientProps, query: firstPage });
                return result?.totalRecordCount ?? 0;
            }

            const key = listKey(serverId, firstPage);
            const cached = client.getQueryData<Page>(key);
            if (cached && typeof cached === 'object' && 'totalRecordCount' in cached) {
                return cached.totalRecordCount ?? 0;
            }

            const page = await list({ apiClientProps, query: firstPage });
            if (!JSON.stringify(key).toLowerCase().includes('random'))
                client.setQueryData(key, page);
            return page.totalRecordCount ?? 0;
        },
        queryKey,
        staleTime: HOUR,
        ...options,
    });
}

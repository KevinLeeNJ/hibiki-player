import { api } from '/@/renderer/api';
import { controller } from '/@/renderer/api/controller';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
import { listCountOptions } from '/@/renderer/api/utils-list-count';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import { AlbumDetailQuery, AlbumListQuery, ListCountQuery } from '/@/shared/types/domain-types';

export const albumQueries = {
    detail: (args: QueryHookArgs<AlbumDetailQuery>) =>
        endpointOptions(
            args,
            queryKeys.albums.detail(args.serverId, args.query),
            api.controller.getAlbumDetail,
        ),
    list: (args: QueryHookArgs<AlbumListQuery>) =>
        endpointOptions(
            args,
            queryKeys.albums.list(
                args.serverId,
                args.query,
                args.query?.artistIds?.length === 1 ? args.query.artistIds[0] : undefined,
            ),
            api.controller.getAlbumList,
        ),
    listCount: (args: QueryHookArgs<ListCountQuery<AlbumListQuery>>) =>
        listCountOptions<AlbumListQuery>(args, {
            count: api.controller.getAlbumListCount,
            list: controller.getAlbumList,
            listKey: queryKeys.albums.list,
            queryKey: queryKeys.albums.count(
                args.serverId,
                args.query,
                args.query?.artistIds?.length === 1 ? args.query?.artistIds[0] : undefined,
            ),
        }),
};

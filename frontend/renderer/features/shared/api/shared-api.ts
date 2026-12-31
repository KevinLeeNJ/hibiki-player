import { queryOptions } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import { MusicFolderListQuery, TagListQuery, UserListQuery } from '/@/shared/types/domain-types';

export const sharedQueries = {
    musicFolders: (args: QueryHookArgs<MusicFolderListQuery>) => {
        return queryOptions({
            queryFn: ({ signal }) => {
                return api.controller.getMusicFolderList({
                    apiClientProps: { serverId: args.serverId, signal },
                });
            },
            queryKey: queryKeys.musicFolders.list(args.serverId),
            ...args.options,
        });
    },
    roles: (args: QueryHookArgs<object>) => {
        return queryOptions({
            queryFn: ({ signal }) => {
                return api.controller.getRoles({
                    apiClientProps: { serverId: args.serverId, signal },
                });
            },
            queryKey: queryKeys.roles.list(args.serverId || ''),
            ...args.options,
        });
    },
    scanStatus: (args: QueryHookArgs<null>) => {
        return queryOptions({
            queryFn: ({ signal }) => {
                return api.controller.getScanStatus({
                    apiClientProps: { serverId: args.serverId, signal },
                });
            },
            queryKey: queryKeys.server.scanStatus(args.serverId),
            ...args.options,
        });
    },
    tagList: (args: QueryHookArgs<TagListQuery>) =>
        endpointOptions(
            args,
            queryKeys.tags.list(args.serverId || '', args.query.type),
            api.controller.getTagList,
            { gcTime: 1000 * 60 * 24, staleTime: 1000 * 60 * 24, structuralSharing: false },
        ),
    users: (args: QueryHookArgs<UserListQuery>) =>
        endpointOptions(
            args,
            queryKeys.users.list(args.serverId || '', args.query),
            api.controller.getUserList,
        ),
};

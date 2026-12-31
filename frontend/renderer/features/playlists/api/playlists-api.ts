import { type QueryClient, queryOptions } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import {
    ListCountQuery,
    PlaylistDetailQuery,
    PlaylistListQuery,
    PlaylistSongListQuery,
} from '/@/shared/types/domain-types';

export const playlistsQueries = {
    detail: (args: QueryHookArgs<PlaylistDetailQuery>) => {
        return queryOptions({
            queryFn: async ({ client, signal }) => {
                const { tracks, ...detail } = await api.controller.getPlaylistDetail({
                    apiClientProps: { serverId: args.serverId, signal },
                    query: args.query,
                });
                // Subsonic already returns all songs. Never overwrite edits or an active refresh.
                if (
                    tracks &&
                    !signal.aborted &&
                    detail._serverId === args.serverId &&
                    detail.id === args.query.id
                ) {
                    const key = queryKeys.playlists.songList(args.serverId, detail.id);
                    if (!client.getQueryState(key)) client.setQueryData(key, tracks);
                }
                return detail;
            },
            queryKey: queryKeys.playlists.detail(args.serverId, args.query.id, args.query),
            ...args.options,
        });
    },
    list: (args: QueryHookArgs<PlaylistListQuery>) => {
        return queryOptions({
            gcTime: 1000 * 60 * 60,
            queryFn: ({ signal }) => {
                return api.controller.getPlaylistList({
                    apiClientProps: { serverId: args.serverId, signal },
                    query: args.query,
                });
            },
            queryKey: queryKeys.playlists.list(args.serverId || '', args.query),
            ...args.options,
        });
    },
    listCount: (args: QueryHookArgs<ListCountQuery<PlaylistListQuery>>) => {
        return queryOptions({
            gcTime: 1000 * 60 * 60,
            queryFn: ({ signal }) => {
                return api.controller.getPlaylistListCount({
                    apiClientProps: { serverId: args.serverId, signal },
                    query: args.query,
                });
            },
            queryKey: queryKeys.playlists.count(
                args.serverId || '',
                Object.keys(args.query).length === 0 ? undefined : args.query,
            ),
            staleTime: 1000 * 60 * 60,
            ...args.options,
        });
    },
    songList: (args: QueryHookArgs<PlaylistSongListQuery>) => {
        return queryOptions({
            queryFn: ({ signal }) => {
                return api.controller.getPlaylistSongList({
                    apiClientProps: { serverId: args.serverId, signal },
                    query: args.query,
                });
            },
            queryKey: queryKeys.playlists.songList(args.serverId || '', args.query.id),
            ...args.options,
        });
    },
    songListIds: (serverId: string, id: string) =>
        queryOptions({
            queryFn: ({ signal }) =>
                api.controller.getPlaylistSongIds({
                    apiClientProps: { serverId, signal },
                    query: { id },
                }),
            queryKey: queryKeys.playlists.songListIds(serverId, id),
        }),
};

export async function tracksToAdd(
    client: QueryClient,
    serverId: string,
    playlistId: string,
    songIds: string[],
    skipDuplicates: boolean,
) {
    if (!skipDuplicates) return songIds;
    const { items } = await client.fetchQuery(playlistsQueries.songListIds(serverId, playlistId));
    const existing = new Set(items);
    return songIds.filter((id) => !existing.has(id));
}

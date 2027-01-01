import { type QueryClient, queryOptions } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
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
    list: (args: QueryHookArgs<PlaylistListQuery>) =>
        endpointOptions(
            args,
            queryKeys.playlists.list(args.serverId || '', args.query),
            api.controller.getPlaylistList,
            { gcTime: 1000 * 60 * 60 },
        ),
    listCount: (args: QueryHookArgs<ListCountQuery<PlaylistListQuery>>) =>
        endpointOptions(
            args,
            queryKeys.playlists.count(
                args.serverId || '',
                Object.keys(args.query).length === 0 ? undefined : args.query,
            ),
            api.controller.getPlaylistListCount,
            { gcTime: 1000 * 60 * 60, staleTime: 1000 * 60 * 60 },
        ),
    songList: (args: QueryHookArgs<PlaylistSongListQuery>) =>
        endpointOptions(
            args,
            queryKeys.playlists.songList(args.serverId || '', args.query.id),
            api.controller.getPlaylistSongList,
        ),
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

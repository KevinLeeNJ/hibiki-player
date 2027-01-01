import { queryOptions } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { controller } from '/@/renderer/api/controller';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
import { listCountOptions } from '/@/renderer/api/utils-list-count';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import {
    AlbumArtistDetailQuery,
    AlbumArtistInfoQuery,
    AlbumArtistListQuery,
    ArtistListQuery,
    FavoriteSongListQuery,
    ListCountQuery,
    TopSongListQuery,
} from '/@/shared/types/domain-types';

export const artistsQueries = {
    albumArtistDetail: (args: QueryHookArgs<AlbumArtistDetailQuery>) =>
        endpointOptions(
            args,
            queryKeys.albumArtists.detail(args.serverId, args.query),
            api.controller.getAlbumArtistDetail,
        ),
    albumArtistInfo: (args: QueryHookArgs<AlbumArtistInfoQuery>) => {
        return queryOptions({
            queryFn: ({ signal }) => {
                return (
                    api.controller.getAlbumArtistInfo?.({
                        apiClientProps: { serverId: args.serverId, signal },
                        query: args.query,
                    }) ?? Promise.resolve(null)
                );
            },
            queryKey: queryKeys.albumArtists.info(args.serverId, args.query),
            ...args.options,
        });
    },
    albumArtistList: (args: QueryHookArgs<AlbumArtistListQuery>) =>
        endpointOptions(
            args,
            queryKeys.albumArtists.list(args.serverId, args.query),
            api.controller.getAlbumArtistList,
        ),
    albumArtistListCount: (args: QueryHookArgs<ListCountQuery<AlbumArtistListQuery>>) =>
        listCountOptions<AlbumArtistListQuery>(args, {
            count: api.controller.getAlbumArtistListCount,
            list: controller.getAlbumArtistList,
            listKey: queryKeys.albumArtists.list,
            queryKey: queryKeys.albumArtists.count(
                args.serverId,
                Object.keys(args.query).length === 0 ? undefined : args.query,
            ),
        }),
    artistList: (args: QueryHookArgs<ArtistListQuery>) =>
        endpointOptions(
            args,
            queryKeys.artists.list(args.serverId, args.query),
            api.controller.getArtistList,
        ),
    artistListCount: (args: QueryHookArgs<ListCountQuery<ArtistListQuery>>) =>
        listCountOptions<ArtistListQuery>(args, {
            list: controller.getArtistList,
            listKey: queryKeys.artists.list,
            queryKey: queryKeys.artists.count(
                args.serverId,
                Object.keys(args.query).length === 0 ? undefined : args.query,
            ),
        }),
    favoriteSongs: (args: QueryHookArgs<FavoriteSongListQuery>) =>
        endpointOptions(
            args,
            queryKeys.albumArtists.favoriteSongs(args.serverId, args.query),
            api.controller.getFavoriteSongs,
        ),
    topSongs: (args: QueryHookArgs<TopSongListQuery>) =>
        endpointOptions(
            args,
            queryKeys.albumArtists.topSongs(args.serverId, args.query),
            api.controller.getTopSongs,
        ),
};

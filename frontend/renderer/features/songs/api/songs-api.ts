import { queryOptions } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { controller } from '/@/renderer/api/controller';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
import { listCountOptions } from '/@/renderer/api/utils-list-count';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import {
    AlbumRadioQuery,
    ArtistRadioQuery,
    GetQueueQuery,
    ListCountQuery,
    RandomSongListQuery,
    SimilarSongsQuery,
    SongListQuery,
} from '/@/shared/types/domain-types';

export const songsQueries = {
    albumRadio: (args: QueryHookArgs<AlbumRadioQuery>) =>
        endpointOptions(
            {
                ...args,
                query: {
                    albumId: args.query.albumId,
                    count: args.query.count ?? 20,
                },
            },
            queryKeys.songs.albumRadio(args.serverId, args.query),
            api.controller.getAlbumRadio,
        ),
    artistRadio: (args: QueryHookArgs<ArtistRadioQuery>) =>
        endpointOptions(
            {
                ...args,
                query: {
                    artistId: args.query.artistId,
                    count: args.query.count ?? 20,
                },
            },
            queryKeys.songs.artistRadio(args.serverId, args.query),
            api.controller.getArtistRadio,
        ),
    getQueue: (args: QueryHookArgs<GetQueueQuery>) => {
        return queryOptions({
            queryFn: ({ signal }) => {
                return api.controller.getPlayQueue({
                    apiClientProps: { serverId: args.serverId, signal },
                });
            },
            queryKey: queryKeys.player.fetch({ type: 'queue' }, args.serverId),
        });
    },
    list: (args: QueryHookArgs<SongListQuery>, imageSize?: number) => {
        const query = { ...args.query, imageSize };
        return endpointOptions(
            { ...args, query },
            queryKeys.songs.list(args.serverId, query),
            controller.getSongList,
        );
    },
    listCount: (args: QueryHookArgs<ListCountQuery<SongListQuery>>) =>
        listCountOptions<SongListQuery>(args, {
            count: api.controller.getSongListCount,
            list: controller.getSongList,
            listKey: queryKeys.songs.list,
            queryKey: queryKeys.songs.count(
                args.serverId,
                Object.keys(args.query).length === 0 ? undefined : args.query,
            ),
        }),
    random: (args: QueryHookArgs<RandomSongListQuery>) =>
        endpointOptions(
            args,
            queryKeys.songs.randomSongList(args.serverId, args.query),
            api.controller.getRandomSongList,
        ),
    similar: (args: QueryHookArgs<SimilarSongsQuery>) =>
        endpointOptions(
            {
                ...args,
                query: {
                    count: args.query.count ?? 50,
                    songId: args.query.songId,
                },
            },
            queryKeys.songs.similar(args.serverId, args.query),
            api.controller.getSimilarSongs,
        ),
};

import orderBy from 'lodash/orderBy';

import { ssApiClient } from '/@/renderer/api/subsonic/subsonic-api';
import { ssNormalize } from '/@/shared/api/subsonic/subsonic-normalize';
import { InternalControllerEndpoint, SongListSort, SortOrder } from '/@/shared/types/domain-types';

type FavoriteArgs = Parameters<InternalControllerEndpoint['getFavoriteSongs']>[0];
type ListSongs = InternalControllerEndpoint['getSongList'];
type TopArgs = Parameters<InternalControllerEndpoint['getTopSongs']>[0];

export async function favoriteSongs(args: FavoriteArgs, list: ListSongs) {
    const byRating = args.query.type === 'rating';
    const { items, totalRecordCount } = await artistTracks(
        list,
        args,
        byRating ? SongListSort.RATING : SongListSort.FAVORITED,
    );
    const matches = items.filter((song) =>
        byRating ? (song.userRating ?? 0) > 2 : song.userFavorite,
    );
    const priority = byRating ? ['userRating', 'userFavorite'] : ['userFavorite', 'userRating'];
    return {
        items: orderBy(
            matches,
            [...priority, 'playCount', 'albumId', 'trackNumber'],
            ['desc', 'desc', 'desc', 'asc', 'asc'],
        ),
        startIndex: 0,
        totalRecordCount,
    };
}

export async function topSongs(args: TopArgs, list: ListSongs, byId = false) {
    const { apiClientProps, query } = args;
    if (query.type === 'personal') {
        const { items, totalRecordCount } = await artistTracks(list, args, SongListSort.PLAY_COUNT);
        return {
            items: orderBy(
                items.filter((song) => song.playCount > 0),
                ['playCount', 'albumId', 'trackNumber'],
                ['desc', 'asc', 'asc'],
            ),
            startIndex: 0,
            totalRecordCount,
        };
    }

    const result = await ssApiClient(apiClientProps).getTopSongsList({
        query: {
            ...(byId ? { id: query.artistId } : { artist: query.artist }),
            count: query.limit,
        },
    });
    if (result.status !== 200) throw new Error('Failed to get top songs');
    const items = (result.body.topSongs?.song || []).map((song) =>
        ssNormalize.song(song, apiClientProps.server),
    );
    return { items, startIndex: 0, totalRecordCount: items.length };
}

function artistTracks(
    list: ListSongs,
    { apiClientProps, query }: FavoriteArgs | TopArgs,
    sortBy: SongListSort,
) {
    return list({
        apiClientProps,
        query: { artistIds: [query.artistId], sortBy, sortOrder: SortOrder.DESC, startIndex: 0 },
    });
}

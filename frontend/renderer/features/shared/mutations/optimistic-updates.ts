import { QueryClient, QueryKey } from '@tanstack/react-query';

import { queryKeys } from '/@/renderer/api/query-keys';
import { infiniteLoaderDataQueryKey } from '/@/renderer/components/item-list/helpers/item-list-infinite-loader';
import { FavoriteArgs, LibraryItem, SetRatingArgs } from '/@/shared/types/domain-types';

export interface PreviousQueryData {
    data: unknown;
    queryKey: QueryKey;
}
type Item = { id: string };
type List = { items: Item[] };

type Patch = { userFavorite: boolean } | { userRating: number };

function createCacheUpdater(client: QueryClient, ids: Set<string>, patch: Patch) {
    const previous: PreviousQueryData[] = [];

    const update = <T>(prefix: QueryKey, transform: (value: T) => T) => {
        for (const [queryKey, data] of client.getQueriesData<T>({ queryKey: prefix })) {
            if (!data) continue;
            const next = transform(data);
            if (next === data) continue;
            previous.push({ data, queryKey });
            client.setQueryData(queryKey, next);
        }
    };

    const item = (value: Item) => (ids.has(value.id) ? { ...value, ...patch } : value);

    const collection =
        <K extends 'data' | 'items' | 'similarArtists' | 'songs'>(key: K) =>
        (value: Record<K, Item[]>) => {
            const items = value[key];
            if (!items) return value;
            const next = mapChanged(items, item);
            return next === items ? value : { ...value, [key]: next };
        };

    const list = collection('items');
    const pages = (value: { pages: List[] }) => {
        const next = mapChanged(value.pages, list);
        return next === value.pages ? value : { ...value, pages: next };
    };

    return { collection, item, list, pages, previous, update };
}

function mapChanged<T>(items: T[], update: (item: T) => T): T[] {
    let changed = false;
    const result = items.map((item) => {
        const next = item && update(item);
        if (next !== item) changed = true;
        return next;
    });
    return changed ? result : items;
}

export const applyOptimisticUpdates = (
    client: QueryClient,
    { apiClientProps: { serverId }, query: { id, type } }: FavoriteArgs | SetRatingArgs,
    patch: Patch,
): PreviousQueryData[] => {
    const ids = new Set(Array.isArray(id) ? id : [id]);
    const { collection, item, list, pages, previous, update } = createCacheUpdater(
        client,
        ids,
        patch,
    );
    const { albumArtists, albums, artists, playlists, songs } = queryKeys;

    switch (type) {
        case LibraryItem.ALBUM:
        case LibraryItem.ALBUM_ARTIST:
        case LibraryItem.ARTIST: {
            const keys =
                type === LibraryItem.ALBUM
                    ? albums
                    : type === LibraryItem.ARTIST
                      ? artists
                      : albumArtists;
            if (type === LibraryItem.ALBUM) {
                update(albums.detail(serverId), item);
                update(['home', 'album'], pages);
            } else if (type === LibraryItem.ALBUM_ARTIST) {
                update(albumArtists.detail(serverId), item);
                update(albumArtists.info(serverId), collection('similarArtists'));
            }
            update(keys.list(serverId), list);
            update(keys.infiniteList(serverId), pages);
            update(infiniteLoaderDataQueryKey(serverId, type), collection('data'));
            break;
        }
        case LibraryItem.PLAYLIST_SONG:
        case LibraryItem.QUEUE_SONG:
        case LibraryItem.SONG:
            update(albums.detail(serverId), collection('songs'));
            update(songs.detail(serverId), item);
            update(playlists.songList(serverId), list);
            update(songs.list(serverId), list);
            update(albumArtists.topSongs(serverId), list);
            if ('userFavorite' in patch) update(['home', 'song'], pages);
            break;
    }

    return previous;
};

export const restoreQueryData = (client: QueryClient, previous: PreviousQueryData[]) => {
    for (const { data, queryKey } of previous) client.setQueryData(queryKey, data);
};

export function invalidateFavoriteSongs(
    client: QueryClient,
    { apiClientProps, query }: FavoriteArgs | SetRatingArgs,
) {
    if (
        [LibraryItem.PLAYLIST_SONG, LibraryItem.QUEUE_SONG, LibraryItem.SONG].includes(query.type)
    ) {
        void client.invalidateQueries({
            queryKey: queryKeys.albumArtists.favoriteSongs(apiClientProps.serverId),
        });
    }
}

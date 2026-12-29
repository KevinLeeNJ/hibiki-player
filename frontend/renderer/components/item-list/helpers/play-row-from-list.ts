import { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { AddToQueueType } from '/@/renderer/store';
import {
    Album,
    AlbumArtist,
    Artist,
    LibraryItem,
    Playlist,
    Song,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

type PlayableArtistItem = AlbumArtist | Artist;

interface PlayerQueueByDataActions {
    addToQueueByData: (data: Song[], type: Play, playSongId?: string) => void;
}

interface PlayerQueueByFetchActions {
    addToQueueByFetch: (
        serverId: string,
        ids: string[],
        itemType: LibraryItem,
        playType: Play,
    ) => void;
}

interface PlayerQueueListQueryActions extends PlayerQueueByDataActions {
    addToQueueByListQuery?: (
        serverId: string,
        query: any,
        itemType: LibraryItem,
        type: AddToQueueType,
        playSongId?: string,
        playSong?: Song,
        options?: { backgroundFillForUniqueId?: string; totalCount?: number },
    ) => Promise<void>;
}

const DEFAULT_CONTEXT_SONGS_WINDOW = 50;

export const playSongFromItemListControl = ({
    allItems,
    index,
    internalState,
    item,
    meta,
    player,
}: {
    allItems?: Song[];
    index?: number;
    internalState?: ItemListStateActions;
    item: Song;
    meta?: Record<string, unknown>;
    player: PlayerQueueByDataActions;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    const singleSongOnly = meta?.singleSongOnly === true;
    const sourceItems = allItems && allItems.length > 0 ? allItems : internalState?.getData();
    const items = (sourceItems as Song[] | undefined)?.filter((d): d is Song =>
        Boolean(d && typeof d === 'object' && 'id' in d),
    );

    if (playType === Play.SHUFFLE && items && items.length > 0) {
        player.addToQueueByData(items, playType, item.id);
        return;
    }

    if (singleSongOnly) {
        player.addToQueueByData([item], playType, item.id);
        return;
    }

    if (index !== undefined && items) {
        player.addToQueueByData(items, playType, item.id);
    }
};

export const playSongFromDefaultListControl = ({
    getCurrentSongUniqueId,
    internalState,
    item,
    listQuery,
    meta,
    player,
    serverId,
    totalItemCount,
}: {
    getCurrentSongUniqueId?: (songId: string) => string | undefined;
    internalState?: ItemListStateActions;
    item: Song;
    listQuery?: Record<string, unknown>;
    meta?: Record<string, unknown>;
    player: PlayerQueueListQueryActions;
    serverId?: string;
    totalItemCount?: number;
}) => {
    if (!internalState) {
        return;
    }

    const data = internalState.getData();
    const validSongs = data.filter((d): d is Song => {
        if (!d || typeof d !== 'object' || !('_itemType' in d)) {
            return false;
        }
        return (d as { _itemType: LibraryItem })._itemType === LibraryItem.SONG;
    });

    const playType = (meta?.playType as Play) || Play.NOW;
    if (playType === Play.SHUFFLE) {
        const immediateSongs = validSongs.length > 0 ? validSongs : [item];
        player.addToQueueByData(immediateSongs, playType, item.id);

        const needsFullListFetch =
            Boolean(listQuery && serverId && player.addToQueueByListQuery) &&
            (totalItemCount === undefined || validSongs.length < totalItemCount);
        if (needsFullListFetch) {
            const backgroundFillForUniqueId = getCurrentSongUniqueId?.(item.id);
            void player.addToQueueByListQuery!(
                serverId!,
                listQuery,
                LibraryItem.SONG,
                Play.SHUFFLE,
                item.id,
                item,
                {
                    backgroundFillForUniqueId,
                    totalCount: totalItemCount,
                },
            );
        }
        return;
    }

    if (validSongs.length === 0) {
        return;
    }

    const clickedIndex = validSongs.findIndex((song) => song.id === item.id);
    if (clickedIndex === -1) {
        return;
    }

    const singleSongOnly = meta?.singleSongOnly === true;
    const isSingleInsert =
        singleSongOnly ||
        playType === Play.NEXT ||
        playType === Play.LAST ||
        playType === Play.NEXT_SHUFFLE ||
        playType === Play.LAST_SHUFFLE;

    const songsToAdd = isSingleInsert
        ? [item]
        : validSongs.slice(
              Math.max(0, clickedIndex - DEFAULT_CONTEXT_SONGS_WINDOW),
              Math.min(validSongs.length, clickedIndex + DEFAULT_CONTEXT_SONGS_WINDOW + 1),
          );

    if (songsToAdd.length > 0) {
        player.addToQueueByData(songsToAdd, playType, item.id);
    }
};

export const playAlbumFromItemListControl = ({
    album,
    meta,
    player,
}: {
    album: Album;
    meta?: Record<string, unknown>;
    player: PlayerQueueByFetchActions;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    player.addToQueueByFetch(album._serverId, [album.id], LibraryItem.ALBUM, playType);
};

export const playArtistFromItemListControl = ({
    artist,
    itemType,
    meta,
    player,
}: {
    artist: PlayableArtistItem;
    itemType: LibraryItem.ALBUM_ARTIST | LibraryItem.ARTIST;
    meta?: Record<string, unknown>;
    player: PlayerQueueByFetchActions;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    player.addToQueueByFetch(artist._serverId, [artist.id], itemType, playType);
};

export const playPlaylistFromItemListControl = ({
    meta,
    player,
    playlist,
}: {
    meta?: Record<string, unknown>;
    player: PlayerQueueByFetchActions;
    playlist: Playlist;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    player.addToQueueByFetch(playlist._serverId, [playlist.id], LibraryItem.PLAYLIST, playType);
};

export const buildPlayableSongControls = (
    player: PlayerQueueByDataActions,
    rows: unknown[],
): Partial<ItemControls> => {
    const resolvePlayable = (item: unknown): null | Song => {
        if (!item || typeof item !== 'object') return null;
        if ('_playableSong' in item) {
            return (item as { _playableSong: null | Song })._playableSong;
        }
        return 'id' in item ? (item as Song) : null;
    };

    return {
        onDoubleClick: ({ item, meta }) => {
            const playable = resolvePlayable(item);
            if (!playable) return;
            const playType = (meta?.playType as Play) || Play.NOW;
            if (meta?.singleSongOnly === true) {
                player.addToQueueByData([playable], playType, playable.id);
                return;
            }
            const queue = rows.map(resolvePlayable).filter((song): song is Song => song !== null);
            player.addToQueueByData(queue.length > 0 ? queue : [playable], playType, playable.id);
        },
    };
};

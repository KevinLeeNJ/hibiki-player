import type { ContextMenuCommand } from '/@/renderer/features/context-menu/context-menu-controller';

import { useMemo } from 'react';

import { AddToPlaylistAction } from '/@/renderer/features/context-menu/actions/add-to-playlist-action';
import { DeletePlaylistAction } from '/@/renderer/features/context-menu/actions/delete-playlist-action';
import { DownloadAction } from '/@/renderer/features/context-menu/actions/download-action';
import { EditGenreAction } from '/@/renderer/features/context-menu/actions/edit-genre-action';
import { EditPlaylistAction } from '/@/renderer/features/context-menu/actions/edit-playlist-action';
import { GetInfoAction } from '/@/renderer/features/context-menu/actions/get-info-action';
import { GoToAction } from '/@/renderer/features/context-menu/actions/go-to-action';
import { MoveQueueItemsAction } from '/@/renderer/features/context-menu/actions/move-queue-items-action';
import { PlayAction } from '/@/renderer/features/context-menu/actions/play-action';
import { PlayRadioAction } from '/@/renderer/features/context-menu/actions/play-radio-action';
import { RemoveFromPlaylistAction } from '/@/renderer/features/context-menu/actions/remove-from-playlist-action';
import { RemoveFromQueueAction } from '/@/renderer/features/context-menu/actions/remove-from-queue-action';
import { SetFavoriteAction } from '/@/renderer/features/context-menu/actions/set-favorite-action';
import { SetRatingAction } from '/@/renderer/features/context-menu/actions/set-rating-action';
import { ShareAction } from '/@/renderer/features/context-menu/actions/share-action';
import { ShowInFileExplorerAction } from '/@/renderer/features/context-menu/actions/show-in-file-explorer-action';
import { ShuffleItemsAction } from '/@/renderer/features/context-menu/actions/shuffle-items-action';
import { ContextMenuPreview } from '/@/renderer/features/context-menu/components/context-menu-preview';
import {
    parseOnlinePlaylistId,
    parseOnlineTrackRef,
} from '/@/renderer/features/playlists/api/online-playlists';
import {
    canDownloadItem,
    canFavoriteItem,
    canRateItem,
    canShareItem,
    isOnlineEntity,
} from '/@/renderer/features/shared/utils/source-capabilities';
import {
    useCurrentServer,
    usePermissions,
    useShowFavorites,
    useShowRatings,
} from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { Album, LibraryItem, Playlist } from '/@/shared/types/domain-types';

const PlaylistActions = ({ items }: { items: Playlist[] }) => {
    const { playlists, userId } = usePermissions();
    const disabled =
        !playlists.editPublic && items.some((item) => item.public && item.ownerId !== userId);
    return (
        <>
            <EditPlaylistAction disabled={disabled} items={items} />
            <DeletePlaylistAction disabled={disabled} items={items} />
            <ContextMenu.Divider />
        </>
    );
};

const LibraryActions = ({ ids, items, type }: ContextMenuCommand & { ids: string[] }) => {
    const server = useCurrentServer();
    const showFavorites = useShowFavorites();
    const showRatings = useShowRatings();
    const queue = type === LibraryItem.QUEUE_SONG;
    const itemType = queue ? LibraryItem.SONG : type;
    const props = { ids, items, itemType };
    const add = (
        <>
            <ContextMenu.Divider />
            <AddToPlaylistAction items={ids} itemType={itemType} />
        </>
    );
    if (type === LibraryItem.GENRE) return add;
    if (type === LibraryItem.PLAYLIST)
        return (
            <>
                {add}
                <ContextMenu.Divider />
                <PlaylistActions items={items} />
            </>
        );

    const hasItems = ids.length > 0;
    const hasDownload = hasItems && items.every((item) => canDownloadItem({ item, server }));
    const hasShare = hasItems && items.every((item) => canShareItem({ item, server }));
    const hasShareSection = hasDownload || hasShare;

    const share = (
        <>
            {hasShareSection && <ContextMenu.Divider />}
            <DownloadAction ids={ids} items={items} />
            <ShareAction {...props} />
        </>
    );
    if (type === LibraryItem.FOLDER)
        return (
            <>
                {add}
                {share}
            </>
        );

    const artist = type === LibraryItem.ALBUM_ARTIST || type === LibraryItem.ARTIST;
    const hasFavorite =
        showFavorites && hasItems && items.every((item) => canFavoriteItem({ item, server }));
    const hasRating =
        showRatings && hasItems && items.every((item) => canRateItem({ item, server }));
    const hasPreferenceSection = hasFavorite || hasRating;

    const seed =
        type === LibraryItem.ALBUM || artist
            ? { id: items[0]?.id, kind: artist ? ('artist' as const) : ('album' as const) }
            : { kind: 'track' as const, queue, song: items[0] };
    return (
        <>
            {queue && <ContextMenu.Divider />}
            <PlayRadioAction disabled={items.length > 1} seed={seed} />
            {type === LibraryItem.PLAYLIST_SONG && (
                <>
                    <ContextMenu.Divider />
                    <RemoveFromPlaylistAction items={items} />
                </>
            )}
            {add}
            {hasPreferenceSection && <ContextMenu.Divider />}
            <SetFavoriteAction {...props} />
            <SetRatingAction {...props} />
            {(type === LibraryItem.SONG || type === LibraryItem.PLAYLIST_SONG || queue) && (
                <EditGenreAction ids={ids} serverId={server?.id} />
            )}
            {share}
            <ContextMenu.Divider />
            {!artist && <GoToAction items={items} />}
            {!artist && type !== LibraryItem.ALBUM && <ShowInFileExplorerAction items={items} />}
            {!artist && !queue && <ContextMenu.Divider />}
        </>
    );
};

const OnlineActions = ({ ids, items, type }: ContextMenuCommand & { ids: string[] }) => {
    const isOnlinePlaylist =
        type === LibraryItem.PLAYLIST &&
        items.length > 0 &&
        items.every((item) => Boolean(parseOnlinePlaylistId(item.id)));
    if (isOnlinePlaylist) {
        return (
            <>
                <ContextMenu.Divider />
                <EditPlaylistAction items={items} />
                <DeletePlaylistAction items={items} />
                <ContextMenu.Divider />
            </>
        );
    }
    const isOnlineSongList =
        (type === LibraryItem.SONG || type === LibraryItem.PLAYLIST_SONG) &&
        items.length > 0 &&
        items.every((item) => Boolean(parseOnlineTrackRef(item)));
    if (!isOnlineSongList) return null;
    return (
        <>
            {type === LibraryItem.PLAYLIST_SONG && (
                <>
                    <ContextMenu.Divider />
                    <RemoveFromPlaylistAction items={items} />
                </>
            )}
            <ContextMenu.Divider />
            <AddToPlaylistAction items={ids} itemType={type} />
            <SetFavoriteAction ids={ids} items={items} itemType={type} />
            <ContextMenu.Divider />
        </>
    );
};

export const ItemMenu = (cmd: ContextMenuCommand) => {
    const { items, type } = cmd;
    const queue = type === LibraryItem.QUEUE_SONG;
    const itemType = queue ? LibraryItem.SONG : type;
    const songs =
        queue || type === LibraryItem.SONG || type === LibraryItem.PLAYLIST_SONG
            ? items
            : undefined;
    const ids = useMemo(() => items.map((item) => item.id), [items]);
    const online = items.some((item) => isOnlineEntity(item));
    const albumSongs =
        type === LibraryItem.ALBUM && items.length === 1 ? (items[0] as Album).songs : undefined;
    const playableSongs = songs ?? albumSongs;
    return (
        <ContextMenu.Content
            bottomStickyContent={<ContextMenuPreview items={items} itemType={itemType} />}
        >
            {queue && (
                <>
                    <RemoveFromQueueAction items={items} />
                    <ContextMenu.Divider />
                </>
            )}
            {(!online || playableSongs?.length) && (
                <PlayAction ids={ids} itemType={itemType} songs={playableSongs} />
            )}
            {queue && (
                <>
                    <MoveQueueItemsAction items={items} />
                    <ShuffleItemsAction items={items} />
                </>
            )}
            {online ? <OnlineActions {...cmd} ids={ids} /> : <LibraryActions {...cmd} ids={ids} />}
            {type !== LibraryItem.FOLDER && type !== LibraryItem.GENRE && (
                <GetInfoAction disabled={items.length === 0} items={items} />
            )}
        </ContextMenu.Content>
    );
};

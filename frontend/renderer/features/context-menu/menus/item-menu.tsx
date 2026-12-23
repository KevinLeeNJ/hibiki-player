import type { ContextMenuCommand } from '/@/renderer/features/context-menu/context-menu-controller';

import { useMemo } from 'react';

import { AddToPlaylistAction } from '/@/renderer/features/context-menu/actions/add-to-playlist-action';
import { DeletePlaylistAction } from '/@/renderer/features/context-menu/actions/delete-playlist-action';
import { DownloadAction } from '/@/renderer/features/context-menu/actions/download-action';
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
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { usePermissions } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem, Playlist } from '/@/shared/types/domain-types';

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
    const queue = type === LibraryItem.QUEUE_SONG;
    const itemType = queue ? LibraryItem.SONG : type;
    const props = { ids, itemType };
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

    const share = (
        <>
            <ContextMenu.Divider />
            <DownloadAction ids={ids} />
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
            <ContextMenu.Divider />
            <SetFavoriteAction {...props} />
            <SetRatingAction {...props} />
            {share}
            <ContextMenu.Divider />
            {!artist && <GoToAction items={items} />}
            {!artist && type !== LibraryItem.ALBUM && <ShowInFileExplorerAction items={items} />}
            {!artist && !queue && <ContextMenu.Divider />}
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
    const online = (queue || type === LibraryItem.SONG) && items.some(isOnlineSong);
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
            <PlayAction ids={ids} itemType={itemType} songs={songs} />
            {queue && (
                <>
                    <MoveQueueItemsAction items={items} />
                    <ShuffleItemsAction items={items} />
                </>
            )}
            {!online && <LibraryActions {...cmd} ids={ids} />}
            {type !== LibraryItem.FOLDER && type !== LibraryItem.GENRE && (
                <GetInfoAction disabled={items.length === 0} items={items} />
            )}
        </ContextMenu.Content>
    );
};

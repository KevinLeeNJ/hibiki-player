import { useEffect, useRef } from 'react';
import { createCallable } from 'react-call';

import { ItemMenu } from '/@/renderer/features/context-menu/menus/item-menu';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import {
    Album,
    AlbumArtist,
    Artist,
    Folder,
    Genre,
    LibraryItem,
    Playlist,
    QueueSong,
    Song,
} from '/@/shared/types/domain-types';

interface ContextMenuControllerProps {
    cmd: ContextMenuCommand;
    event: React.MouseEvent<unknown>;
}

export const ContextMenuController = createCallable<ContextMenuControllerProps, void>(
    ({ cmd, event }) => {
        const triggerRef = useRef<HTMLDivElement>(null);
        const isExecuted = useRef(false);

        useEffect(() => {
            if (isExecuted.current || !triggerRef.current) return;
            isExecuted.current = true;
            event.preventDefault();
            triggerRef.current.dispatchEvent(
                new MouseEvent('contextmenu', {
                    bubbles: true,
                    clientX: event.clientX,
                    clientY: event.clientY,
                }),
            );
        }, [event]);

        return (
            <ContextMenu>
                <ContextMenu.Target>
                    <div
                        ref={triggerRef}
                        style={{
                            height: 0,
                            left: 0,
                            pointerEvents: 'none',
                            position: 'absolute',
                            top: 0,
                            userSelect: 'none',
                            width: 0,
                        }}
                    />
                </ContextMenu.Target>
                <ItemMenu {...cmd} />
            </ContextMenu>
        );
    },
);

export type ContextMenuCommand =
    | { items: Album[]; type: LibraryItem.ALBUM }
    | { items: AlbumArtist[]; type: LibraryItem.ALBUM_ARTIST }
    | { items: Artist[]; type: LibraryItem.ARTIST }
    | { items: Folder[]; type: LibraryItem.FOLDER }
    | { items: Genre[]; type: LibraryItem.GENRE }
    | { items: Playlist[]; type: LibraryItem.PLAYLIST }
    | { items: QueueSong[]; type: LibraryItem.QUEUE_SONG }
    | { items: Song[]; type: LibraryItem.PLAYLIST_SONG }
    | { items: Song[]; type: LibraryItem.SONG };

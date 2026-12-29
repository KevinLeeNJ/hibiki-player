import { useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';

import { getTitlePath } from '/@/renderer/components/item-list/helpers/get-title-path';
import {
    ItemListStateItemWithRequiredProperties,
    selectItemRangeInState,
} from '/@/renderer/components/item-list/helpers/item-list-state';
import { playSongFromDefaultListControl } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import { DefaultItemControlProps, ItemControls } from '/@/renderer/components/item-list/types';
import {
    getMusicStreamingPlatforms,
    isOnlineAlbumId,
    isOnlineArtistId,
    isOnlineEntityId,
    mergeSongs,
    parseOnlineAlbumId,
    parseOnlineArtistId,
} from '/@/renderer/features/artists/api/merge-streaming';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { useSetRating } from '/@/renderer/features/shared/hooks/use-set-rating';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useAppStore, useSettingsStore } from '/@/renderer/store';
import { Album, LibraryItem, QueueSong, Song } from '/@/shared/types/domain-types';
import { Play, TableColumn } from '/@/shared/types/types';

interface UseDefaultItemListControlsArgs {
    enableMultiSelect?: boolean;
    onColumnReordered?: (
        columnIdFrom: TableColumn,
        columnIdTo: TableColumn,
        edge: 'bottom' | 'left' | 'right' | 'top' | null,
    ) => void;
    onColumnResized?: (columnId: TableColumn, width: number) => void;
    overrides?: Partial<ItemControls>;
}

const NAVIGABLE_LIST_ITEM_TYPES = new Set<LibraryItem>([
    LibraryItem.ALBUM,
    LibraryItem.ALBUM_ARTIST,
    LibraryItem.ARTIST,
    LibraryItem.GENRE,
    LibraryItem.PLAYLIST,
]);

export const isNavigableItemType = (itemType: LibraryItem): boolean =>
    NAVIGABLE_LIST_ITEM_TYPES.has(itemType);

const itemTypeMapping = {
    [LibraryItem.ALBUM]: LibraryItem.ALBUM,
    [LibraryItem.ALBUM_ARTIST]: LibraryItem.ALBUM_ARTIST,
    [LibraryItem.ARTIST]: LibraryItem.ARTIST,
    [LibraryItem.GENRE]: LibraryItem.GENRE,
    [LibraryItem.PLAYLIST]: LibraryItem.PLAYLIST,
    [LibraryItem.PLAYLIST_SONG]: LibraryItem.SONG,
    [LibraryItem.QUEUE_SONG]: LibraryItem.SONG,
};

export const useDefaultItemListControls = (args?: UseDefaultItemListControlsArgs) => {
    const player = usePlayer();
    const navigate = useNavigate();
    const navigateRef = useRef(navigate);
    const setFavorite = useSetFavorite();
    const setRating = useSetRating();

    const playerRef = useRef(player);
    const setFavoriteRef = useRef(setFavorite);
    const setRatingRef = useRef(setRating);
    playerRef.current = player;
    setFavoriteRef.current = setFavorite;
    setRatingRef.current = setRating;

    useEffect(() => {
        navigateRef.current = navigate;
    }, [navigate]);

    const { enableMultiSelect = true, onColumnReordered, onColumnResized, overrides } = args || {};

    const controls: ItemControls = useMemo(() => {
        return {
            onClick: ({ event, internalState, item, itemType }: DefaultItemControlProps) => {
                if (!item || !internalState || !event) {
                    return;
                }

                // Extract rowId from the item
                const rowId = internalState.extractRowId(item);
                if (!rowId) return;

                // Use the item directly (rowId is separate, used only as key in state)
                const itemListItem = item as ItemListStateItemWithRequiredProperties;

                // Check if ctrl/cmd key is held for multi-selection
                if (event.ctrlKey || event.metaKey) {
                    const isCurrentlySelected = internalState.isSelected(rowId);

                    if (isCurrentlySelected) {
                        // Remove this item from selection
                        const currentSelected = internalState.getSelected();
                        const filteredSelected = currentSelected.filter(
                            (
                                selectedItem,
                            ): selectedItem is ItemListStateItemWithRequiredProperties =>
                                typeof selectedItem === 'object' &&
                                selectedItem !== null &&
                                internalState.extractRowId(selectedItem) !== rowId,
                        );
                        internalState.setSelected(filteredSelected);
                    } else {
                        // Add this item to selection
                        const currentSelected = internalState.getSelected();
                        const newSelected = [
                            ...currentSelected.filter(
                                (
                                    selectedItem,
                                ): selectedItem is ItemListStateItemWithRequiredProperties =>
                                    typeof selectedItem === 'object' && selectedItem !== null,
                            ),
                            itemListItem,
                        ];
                        internalState.setSelected(newSelected);
                    }
                }
                // Check if shift key is held for range selection
                else if (event.shiftKey) {
                    const selectedItems = internalState.getSelected();
                    const lastSelectedItem = selectedItems[selectedItems.length - 1];

                    if (
                        lastSelectedItem &&
                        typeof lastSelectedItem === 'object' &&
                        lastSelectedItem !== null
                    ) {
                        selectItemRangeInState(internalState, rowId, lastSelectedItem);
                    } else {
                        // No previous selection, just select this item
                        internalState.setSelected([itemListItem]);
                    }
                } else {
                    if (isNavigableItemType(itemType)) {
                        const path = getTitlePath(itemType, item.id);
                        if (path) {
                            navigateRef.current(path, { state: { item } });
                            return;
                        }
                    }

                    // Regular click - deselect all others and select only this item
                    // If this item is already the only selected item, deselect it
                    const selectedItems = internalState.getSelected();
                    const isOnlySelected =
                        selectedItems.length === 1 &&
                        typeof selectedItems[0] === 'object' &&
                        selectedItems[0] !== null &&
                        internalState.extractRowId(selectedItems[0]) === rowId;

                    if (isOnlySelected) {
                        internalState.clearSelected();
                    } else {
                        internalState.setSelected([itemListItem]);
                    }
                }
            },

            onColumnReordered: ({
                columnIdFrom,
                columnIdTo,
                edge,
            }: {
                columnIdFrom: TableColumn;
                columnIdTo: TableColumn;
                edge: 'bottom' | 'left' | 'right' | 'top' | null;
            }) => {
                onColumnReordered?.(columnIdFrom, columnIdTo, edge);
            },

            onColumnResized: onColumnResized
                ? ({ columnId, width }: { columnId: TableColumn; width: number }) =>
                      onColumnResized(columnId, width)
                : undefined,

            onDoubleClick: ({ internalState, item, itemType, meta }: DefaultItemControlProps) => {
                if (!item || !internalState) {
                    return;
                }

                internalState.setSelected([item]);

                if (isNavigableItemType(itemType)) {
                    const path = getTitlePath(itemType, item.id);
                    if (path) {
                        navigateRef.current(path, { state: { item } });
                        return;
                    }
                }

                if (itemType === LibraryItem.SONG || itemType === LibraryItem.PLAYLIST_SONG) {
                    playSongFromDefaultListControl({
                        internalState,
                        item: item as Song,
                        meta,
                        player: playerRef.current,
                    });
                    return;
                }

                if (itemType === LibraryItem.QUEUE_SONG) {
                    const queueSong = item as QueueSong;
                    if (queueSong._uniqueId) {
                        playerRef.current.mediaPlay(queueSong._uniqueId);
                    }
                }
            },

            onExpand: ({ item, itemType }: DefaultItemControlProps) => {
                if (!item) return;

                const itemListItem = item as ItemListStateItemWithRequiredProperties;
                const setGlobalExpanded = useAppStore.getState().actions.setGlobalExpanded;
                const globalExpanded = useAppStore.getState().globalExpanded;

                if (globalExpanded?.item?.id === item.id) {
                    setGlobalExpanded(null);
                } else {
                    const itemForStore: ItemListStateItemWithRequiredProperties & {
                        imageId: null | string;
                    } = {
                        ...itemListItem,
                        imageId: (itemListItem as { imageId?: null | string }).imageId ?? null,
                    };
                    setGlobalExpanded({
                        item: itemForStore,
                        itemType,
                    });
                }
            },

            onFavorite: ({
                favorite,
                item,
                itemType,
            }: DefaultItemControlProps & { favorite: boolean }) => {
                if (!item) {
                    return;
                }

                if (isOnlineEntityId(item.id) || item._serverId?.startsWith('online:')) {
                    const onlineSong =
                        (itemType === LibraryItem.SONG || itemType === LibraryItem.PLAYLIST_SONG) &&
                        /^online:(wy|tx|kg):[^:]+$/.test(item.id);
                    if (!onlineSong) {
                        return;
                    }
                }

                const apiItemType = itemTypeMapping[itemType] || itemType;

                if (!item.id || !item._serverId) {
                    return;
                }

                setFavoriteRef.current(item._serverId, [item.id], apiItemType, favorite);
            },

            onMore: ({ event, internalState, item, itemType }: DefaultItemControlProps) => {
                if (!item || !event) {
                    return;
                }

                // For context menus, prioritize the itemType prop when it's PLAYLIST_SONG or QUEUE_SONG
                // This is because playlist/queue songs are Song objects (_itemType: SONG) but need special context menus
                // Otherwise, use the item's _itemType if available, or fall back to the mapped itemType
                const actualItemType =
                    itemType === LibraryItem.PLAYLIST_SONG || itemType === LibraryItem.QUEUE_SONG
                        ? itemType
                        : (item as any)?._itemType || itemTypeMapping[itemType] || itemType;

                // If no internalState, call ContextMenuController directly
                if (!internalState) {
                    return ContextMenuController.call({
                        cmd: { items: [item] as any[], type: actualItemType as any },
                        event,
                    });
                }

                const rowId = internalState.extractRowId(item);

                if (!rowId) return;

                if (!enableMultiSelect) {
                    return ContextMenuController.call({
                        cmd: { items: [item] as any[], type: actualItemType as any },
                        event,
                    });
                }

                // If none selected, select this item
                if (internalState.getSelected().length === 0) {
                    internalState.setSelected([item]);
                    return ContextMenuController.call({
                        cmd: { items: [item] as any[], type: actualItemType as any },
                        event,
                    });
                }
                // If this item is not already selected, replace the selection with this item
                else if (!internalState.isSelected(rowId)) {
                    internalState.setSelected([item]);
                    return ContextMenuController.call({
                        cmd: { items: [item] as any[], type: actualItemType as any },
                        event,
                    });
                }

                const selectedItems = internalState.getSelected();

                // For multiple selected items, prioritize the itemType prop for PLAYLIST_SONG/QUEUE_SONG
                // Otherwise use the first item's _itemType or the mapped type
                const selectedItemType =
                    itemType === LibraryItem.PLAYLIST_SONG || itemType === LibraryItem.QUEUE_SONG
                        ? itemType
                        : selectedItems.length > 0 && (selectedItems[0] as any)?._itemType
                          ? (selectedItems[0] as any)._itemType
                          : itemTypeMapping[itemType] || itemType;

                return ContextMenuController.call({
                    cmd: { items: selectedItems as any[], type: selectedItemType as any },
                    event,
                });
            },

            onPlay: ({
                item,
                itemType,
                playType,
            }: DefaultItemControlProps & { playType: Play }) => {
                if (!item) {
                    return;
                }

                const isOnline =
                    isOnlineEntityId(item.id) || Boolean(item._serverId?.startsWith('online:'));

                if (isOnline) {
                    const effectiveType =
                        (item as { _itemType?: LibraryItem })._itemType ?? itemType;
                    if (
                        effectiveType === LibraryItem.SONG ||
                        effectiveType === LibraryItem.PLAYLIST_SONG ||
                        effectiveType === LibraryItem.QUEUE_SONG
                    ) {
                        playerRef.current.addToQueueByData([item as Song], playType);
                        return;
                    }

                    const streaming = getDesktopBridge()?.hostBridge?.streaming;
                    if (!streaming) {
                        return;
                    }

                    if (isOnlineAlbumId(item.id)) {
                        const existingSongs = (item as Album).songs;
                        if (existingSongs?.length) {
                            playerRef.current.addToQueueByData(existingSongs, playType);
                            return;
                        }
                        const parsed = parseOnlineAlbumId(item.id);
                        if (!parsed?.albumId) {
                            return;
                        }
                        const onlineSearch = useSettingsStore.getState?.()?.onlineSearch;
                        const platforms = getMusicStreamingPlatforms(
                            onlineSearch?.platforms,
                            onlineSearch?.enabled,
                        );
                        void streaming
                            .albumDetail({
                                albumId: parsed.albumId,
                                artist:
                                    (item as Album).albumArtists?.[0]?.name ||
                                    (item as Album).albumArtistName ||
                                    undefined,
                                name: (item as Album).name || undefined,
                                platform: parsed.platform,
                                platforms,
                            })
                            .then((res) => {
                                const songs = mergeSongs([], res.songs ?? []);
                                if (songs.length > 0) {
                                    playerRef.current.addToQueueByData(songs, playType);
                                }
                            })
                            .catch((error) => {
                                console.error('Failed to play online album:', error);
                            });
                        return;
                    }

                    if (isOnlineArtistId(item.id)) {
                        const parsed = parseOnlineArtistId(item.id);
                        const artistName = (item as { name?: string }).name || parsed?.name || '';
                        if (!artistName && !parsed?.artistId) {
                            return;
                        }
                        const onlineSearch = useSettingsStore.getState?.()?.onlineSearch;
                        const platforms = getMusicStreamingPlatforms(
                            onlineSearch?.platforms,
                            onlineSearch?.enabled,
                        );
                        void streaming
                            .artistDetail({
                                artistId: parsed?.artistId,
                                limit: 25,
                                name: artistName,
                                platform: parsed?.platform,
                                platforms,
                            })
                            .then((res) => {
                                const songs = mergeSongs([], res.topSongs ?? [], 25);
                                if (songs.length > 0) {
                                    playerRef.current.addToQueueByData(songs, playType);
                                }
                            })
                            .catch((error) => {
                                console.error('Failed to play online artist:', error);
                            });
                        return;
                    }

                    return;
                }

                playerRef.current.addToQueueByFetch(item._serverId, [item.id], itemType, playType);
            },

            onRating: ({
                item,
                itemType,
                rating,
            }: DefaultItemControlProps & { rating: number }) => {
                if (!item) {
                    return;
                }

                if (isOnlineEntityId(item.id) || item._serverId?.startsWith('online:')) {
                    return;
                }

                const apiItemType = itemTypeMapping[itemType] || itemType;

                if (!item.id || !item._serverId) {
                    return;
                }

                const previousRating = (item as { userRating: number }).userRating || 0;

                let newRating = rating;

                if (previousRating === rating) {
                    newRating = 0;
                }

                setRatingRef.current(item._serverId, [item.id], apiItemType, newRating);
            },

            ...overrides,
        };
    }, [enableMultiSelect, overrides, onColumnReordered, onColumnResized]);

    return controls;
};

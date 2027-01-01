import { openContextModal } from '@mantine/modals';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { motion } from 'motion/react';
import { createContext, memo, MouseEvent, useCallback, useContext, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link, useLocation } from 'react-router';

import collapsedSidebarItemStyles from './collapsed-sidebar-item.module.css';
import styles from './sidebar-playlist-list.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage, useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import imageColumnStyles from '/@/renderer/components/item-list/item-table-list/columns/image-column.module.css';
import { OnlineSourceIconBadge } from '/@/renderer/components/item-list/item-table-list/columns/online-source-badge';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    parseOnlinePlaylistId,
    useAllOnlinePlaylists,
} from '/@/renderer/features/playlists/api/online-playlists';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import { useIsMutatingSidebarPlaylistFolderMove } from '/@/renderer/features/playlists/mutations/sidebar-playlist-folder-move-mutation';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { ItemRowPlayControls } from '/@/renderer/features/shared/components/item-row-play-controls';
import { PlayButton } from '/@/renderer/features/shared/components/play-button';
import {
    LONG_PRESS_PLAY_BEHAVIOR,
    PlayTooltip,
} from '/@/renderer/features/shared/components/play-button-group';
import { RefreshButton } from '/@/renderer/features/shared/components/refresh-button';
import {
    PlaylistFolderDragExpandProvider,
    PlaylistFolderScope,
    PlaylistFolderViews,
    PlaylistRootAccordionControl,
    usePlaylistFolderState,
    usePlaylistFolderViewState,
    usePlaylistNavigationState,
} from '/@/renderer/features/sidebar/components/playlist-folder-tree';
import {
    collectFolderPaths,
    reorderPlaylistIds,
} from '/@/renderer/features/sidebar/utils/playlist-folders';
import { isPlaylistRouteActive } from '/@/renderer/features/sidebar/utils/sidebar-route-match';
import { useDragDrop } from '/@/renderer/hooks/use-drag-drop';
import { useDragMonitor } from '/@/renderer/hooks/use-drag-monitor';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { preloadPlaylist } from '/@/renderer/router/route-preload';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCurrentPlaylistContextId,
    useCurrentServer,
    useCurrentServerId,
    usePermissions,
    usePlayButtonBehavior,
    useSidebarPlaylistListFilterRegex,
    useSidebarPlaylistMode,
    useSidebarPlaylistSorting,
} from '/@/renderer/store';
import { formatDurationString } from '/@/renderer/utils';
import { Accordion } from '/@/shared/components/accordion/accordion';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { animationProps } from '/@/shared/components/animations/animation-props';
import { animationVariants } from '/@/shared/components/animations/animation-variants';
import { ButtonProps } from '/@/shared/components/button/button';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { LoadingOverlay } from '/@/shared/components/loading-overlay/loading-overlay';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import {
    LibraryItem,
    Playlist,
    PlaylistListSort,
    Song,
    SortOrder,
} from '/@/shared/types/domain-types';
import { DragData, DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';
import { Play } from '/@/shared/types/types';

const MotionLink = motion.create(Link);

const playlistRowDimVariants = animationVariants.combine(animationVariants.fadeIn, {
    hidden: { opacity: 0.5 },
});

const getPlaylistOrderKey = (serverId: string | undefined, scope: PlaylistFolderScope) => {
    const sid = serverId || 'local';
    return `playlist_order:${sid}:${scope}`;
};

export const SidebarPlaylistAddDragContext = createContext(false);

const isAddToPlaylistDragSource = (source: DragData) => {
    return (
        source.itemType !== undefined &&
        source.type !== DragTarget.PLAYLIST &&
        (source.operation?.includes(DragOperation.ADD) ?? false)
    );
};

export const useSidebarPlaylistAddDragMonitor = () => {
    const [isAddDragActive, setIsAddDragActive] = useState(false);

    const handleAddDragStart = useCallback(() => {
        setIsAddDragActive(true);
    }, []);

    const handleAddDragDrop = useCallback(() => {
        setIsAddDragActive(false);
    }, []);

    useDragMonitor({
        canMonitor: isAddToPlaylistDragSource,
        onDragStart: handleAddDragStart,
        onDrop: handleAddDragDrop,
    });

    return isAddDragActive;
};

export interface PlaylistRowButtonProps extends Omit<ButtonProps, 'onContextMenu' | 'onPlay'> {
    // Collapsed sidebar: image only, name in a tooltip, no play controls
    iconOnly?: boolean;
    item: Playlist;
    name: string;
    onContextMenu: (e: MouseEvent<HTMLAnchorElement>, item: Playlist) => void;
    onReorder?: (sourceIds: string[], targetId: string, edge: 'bottom' | 'top' | null) => void;
    to: string;
}

export const PlaylistRowButton = memo(
    ({ iconOnly, item, name, onContextMenu, onReorder, to }: PlaylistRowButtonProps) => {
        const url = {
            pathname: generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: to }),
            state: { item },
        };
        const { t } = useTranslation();
        const location = useLocation();
        const sidebarPlaylistSorting = useSidebarPlaylistSorting();
        const sidebarPlaylistMode = useSidebarPlaylistMode();
        const isCompact = sidebarPlaylistMode === 'compact';
        const activePlaylistId = useCurrentPlaylistContextId();
        const isViewed = isPlaylistRouteActive(location.pathname, item.id);
        const isPlaying = activePlaylistId === item.id;

        const [isHovered, setIsHovered] = useState(false);
        const onlineRef = parseOnlinePlaylistId(item.id);
        const isSmartPlaylist = Boolean(item.rules) || Boolean(onlineRef);
        const isAddDragActive = useContext(SidebarPlaylistAddDragContext);

        const { isDraggedOver, isDragging, ref } = useDragDrop<HTMLAnchorElement>({
            drag: {
                getId: () => {
                    return item && item.id ? [item.id] : [];
                },
                getItem: () => {
                    return item ? [item] : [];
                },
                itemType: LibraryItem.PLAYLIST,
                operation: [DragOperation.ADD, DragOperation.REORDER],
                target: DragTarget.PLAYLIST,
            },
            drop: {
                canDrop: (args) => {
                    if (onlineRef) return false;
                    // Allow dropping items into a playlist (ADD)
                    const canAdd =
                        !isSmartPlaylist &&
                        args.source.itemType !== undefined &&
                        args.source.type !== DragTarget.PLAYLIST &&
                        (args.source.operation?.includes(DragOperation.ADD) ?? false);

                    // Allow reordering playlists when source is playlist and operation includes REORDER
                    // do not allow cross-scope reorders
                    const canReorder =
                        args.source.itemType === LibraryItem.PLAYLIST &&
                        args.source.type === DragTarget.PLAYLIST &&
                        (args.source.operation?.includes(DragOperation.REORDER) ?? false);
                    return canAdd || (canReorder && sidebarPlaylistSorting);
                },
                getData: () => {
                    return {
                        id: [to],
                        item: [],
                        itemType: LibraryItem.PLAYLIST,
                        type: DragTarget.PLAYLIST,
                    };
                },
                onDrag: () => {
                    return;
                },
                onDragLeave: () => {
                    return;
                },
                onDrop: (args) => {
                    const sourceItemType = args.source.itemType as LibraryItem;
                    const sourceIds = args.source.id;

                    // Handle playlist reordering locally
                    if (
                        sourceItemType === LibraryItem.PLAYLIST &&
                        (args.source.operation?.includes(DragOperation.REORDER) ?? false) &&
                        args.edge &&
                        (args.edge === 'top' || args.edge === 'bottom') &&
                        onReorder
                    ) {
                        const sourceItems = Array.isArray(args.source.item)
                            ? (args.source.item as Playlist[])
                            : undefined;

                        // Prevent cross-scope reorders (owned <-> shared)
                        if (sourceItems && sourceItems.length > 0) {
                            if (sourceItems.some((si) => si.ownerId !== item.ownerId)) {
                                return;
                            }
                        }

                        onReorder(sourceIds, to, args.edge);
                        return;
                    }

                    if (isSmartPlaylist) {
                        return;
                    }

                    const modalProps: {
                        albumId?: string[];
                        artistId?: string[];
                        folderId?: string[];
                        genreId?: string[];
                        initialSelectedIds?: string[];
                        playlistId?: string[];
                        songId?: string[];
                    } = {
                        initialSelectedIds: [to],
                    };

                    switch (sourceItemType) {
                        case LibraryItem.ALBUM:
                            modalProps.albumId = sourceIds;
                            break;
                        case LibraryItem.ALBUM_ARTIST:
                        case LibraryItem.ARTIST:
                            modalProps.artistId = sourceIds;
                            break;
                        case LibraryItem.FOLDER:
                            modalProps.folderId = sourceIds;
                            break;
                        case LibraryItem.GENRE:
                            modalProps.genreId = sourceIds;
                            break;
                        case LibraryItem.PLAYLIST:
                            modalProps.playlistId = sourceIds;
                            break;
                        case LibraryItem.PLAYLIST_SONG:
                        case LibraryItem.QUEUE_SONG:
                        case LibraryItem.SONG:
                            if (args.source.item && Array.isArray(args.source.item)) {
                                const songs = args.source.item as Song[];
                                modalProps.songId = songs.map((song) => song.id);
                            } else {
                                modalProps.songId = sourceIds;
                            }
                            break;
                        default:
                            return;
                    }

                    openContextModal({
                        innerProps: modalProps,
                        modal: 'addToPlaylist',
                        size: 'lg',
                        title: t('form.addToPlaylist.title'),
                    });
                },
            },
            isEnabled: !onlineRef,
        });

        const player = usePlayer();
        const serverId = useCurrentServerId();

        const permissions = usePermissions();
        const playButtonBehavior = usePlayButtonBehavior();

        const handlePlay = useCallback(
            (id: string, type: Play) => {
                if (onlineRef) {
                    const streaming = getDesktopBridge()?.hostBridge?.streaming;
                    if (!streaming) return;
                    void streaming
                        .playlistTracks(onlineRef.platform, onlineRef.playlistId)
                        .then((res) => {
                            const queue = (res?.tracks ?? []).map(streamingTrackToSong);
                            if (queue.length > 0) player.addToQueueByData(queue, type);
                        })
                        .catch((err) => {
                            toast.error({
                                message:
                                    err instanceof Error ? err.message : t('error.genericError'),
                            });
                        });
                    return;
                }
                player.addToQueueByFetch(serverId, [id], LibraryItem.PLAYLIST, type);
            },
            [onlineRef, player, serverId, t],
        );

        const imageUrl = useItemImageUrl({
            id: onlineRef ? undefined : item.imageId || undefined,
            itemType: LibraryItem.PLAYLIST,
            type: 'table',
        });
        const resolvedSrc = onlineRef ? item.imageUrl || undefined : imageUrl;

        const preparePlaylist = () => {
            if (!onlineRef && !isViewed && !isDragging) preloadPlaylist(serverId, to);
        };

        const isDimmed = isDragging || (isSmartPlaylist && isAddDragActive);

        return (
            <MotionLink
                {...animationProps.fadeIn}
                animate={isDimmed ? 'hidden' : 'show'}
                className={clsx(styles.row, {
                    [styles.rowActive]: isViewed && !iconOnly,
                    [styles.rowCompact]: isCompact && !iconOnly,
                    [styles.rowDraggedOver]: isDraggedOver && !isSmartPlaylist,
                    [styles.rowHover]: isHovered && !iconOnly,
                    [styles.rowIconOnly]: iconOnly,
                })}
                initial={false}
                onContextMenu={(e: MouseEvent<HTMLAnchorElement>) => {
                    e.preventDefault();
                    onContextMenu(e, item);
                }}
                onFocus={preparePlaylist}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
                onPointerDown={(event) => {
                    if (event.button === 0) preparePlaylist();
                }}
                ref={ref}
                to={url}
                variants={playlistRowDimVariants}
            >
                {iconOnly ? (
                    <Tooltip label={name} openDelay={0} position="right">
                        <div
                            className={clsx(styles.iconOnlyImage, {
                                [styles.iconOnlyImageActive]: isViewed,
                            })}
                        >
                            <ItemImage
                                blurHash={item.blurHash}
                                containerClassName={styles.imageContainer}
                                dominantColor={item.dominantColor}
                                id={item.imageId}
                                itemType={LibraryItem.PLAYLIST}
                                src={resolvedSrc}
                                thumbHash={item.thumbHash}
                                type="table"
                            />
                            {isPlaying && (
                                <span aria-hidden="true" className={styles.iconOnlyPlayingBadge} />
                            )}
                            {isHovered && (
                                <div className={imageColumnStyles.playButtonOverlay}>
                                    <PlayTooltip type={playButtonBehavior}>
                                        <PlayButton
                                            fill
                                            onClick={() => handlePlay(to, playButtonBehavior)}
                                            onLongPress={() =>
                                                handlePlay(
                                                    to,
                                                    LONG_PRESS_PLAY_BEHAVIOR[playButtonBehavior],
                                                )
                                            }
                                        />
                                    </PlayTooltip>
                                </div>
                            )}
                        </div>
                    </Tooltip>
                ) : isCompact ? (
                    <>
                        <div className={styles.nameRow}>
                            <Text
                                className={clsx(styles.compactName, {
                                    [styles.nameActive]: isViewed,
                                    [styles.namePlaying]: isPlaying && !isViewed,
                                })}
                                fw={isViewed ? 600 : 500}
                                size="md"
                            >
                                {onlineRef && <OnlineSourceIconBadge item={item} />}
                                {name}
                            </Text>
                            {isPlaying && (
                                <Icon
                                    aria-label={t('page.sidebar.nowPlaying')}
                                    className={styles.playingIndicator}
                                    icon="volumeMax"
                                    size="xs"
                                />
                            )}
                        </div>
                        {isHovered && (
                            <ItemRowPlayControls
                                className={clsx(styles.controls, styles.controlsCompact)}
                                onPlay={(playType) => handlePlay(to, playType)}
                            />
                        )}
                    </>
                ) : (
                    <>
                        <div className={styles.rowGroup}>
                            <ItemImage
                                blurHash={item.blurHash}
                                containerClassName={styles.imageContainer}
                                dominantColor={item.dominantColor}
                                id={item.imageId}
                                itemType={LibraryItem.PLAYLIST}
                                src={resolvedSrc}
                                thumbHash={item.thumbHash}
                            />
                            <div className={styles.metadata}>
                                <div className={styles.nameRow}>
                                    <Text
                                        className={clsx(styles.name, {
                                            [styles.nameActive]: isViewed,
                                            [styles.namePlaying]: isPlaying && !isViewed,
                                        })}
                                        fw={isViewed ? 600 : 500}
                                        size="md"
                                    >
                                        {onlineRef && <OnlineSourceIconBadge item={item} />}
                                        {name}
                                    </Text>
                                    {isPlaying && (
                                        <Icon
                                            aria-label={t('page.sidebar.nowPlaying')}
                                            className={styles.playingIndicator}
                                            icon="volumeMax"
                                            size="xs"
                                        />
                                    )}
                                </div>
                                <div className={styles.metadataGroup}>
                                    <div
                                        className={clsx(
                                            styles.metadataGroupItem,
                                            styles.metadataGroupItemNoShrink,
                                        )}
                                    >
                                        <Icon color="muted" icon="itemSong" size="sm" />
                                        <Text isMuted size="sm">
                                            {item.songCount || 0}
                                        </Text>
                                    </div>
                                    {!onlineRef && (
                                        <div className={styles.metadataGroupItem}>
                                            <Icon color="muted" icon="duration" size="sm" />
                                            <Text isMuted size="sm">
                                                {formatDurationString(item.duration ?? 0)}
                                            </Text>
                                        </div>
                                    )}
                                    {!onlineRef &&
                                        item.ownerId === permissions.userId &&
                                        Boolean(item.public) && (
                                            <div className={styles.metadataGroupItem}>
                                                <Text isMuted size="sm">
                                                    {t('common.public')}
                                                </Text>
                                            </div>
                                        )}
                                    {!onlineRef && item.ownerId !== permissions.userId && (
                                        <div className={styles.metadataGroupItem}>
                                            <Icon color="muted" icon="user" size="sm" />
                                            <Text isMuted size="sm">
                                                {item.owner}
                                            </Text>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {isHovered && (
                            <ItemRowPlayControls
                                className={styles.controls}
                                onPlay={(playType) => handlePlay(to, playType)}
                            />
                        )}
                    </>
                )}
            </MotionLink>
        );
    },
);

const handlePlaylistContextMenu = (e: MouseEvent<HTMLAnchorElement>, playlist: Playlist) => {
    e.preventDefault();
    e.stopPropagation();
    ContextMenuController.call({
        cmd: { items: [playlist], type: LibraryItem.PLAYLIST },
        event: e,
    });
};

const SidebarPlaylistRefreshButton = () => {
    const server = useCurrentServer();
    const queryClient = useQueryClient();
    const listKey = queryKeys.playlists.list(server?.id || '');
    const isFetching =
        useIsFetching({ queryKey: listKey }) +
            useIsFetching({ queryKey: ['streaming', 'accountPlaylists'] }) >
        0;

    return (
        <RefreshButton
            loading={isFetching}
            onClick={(e) => {
                e.stopPropagation();
                queryClient.invalidateQueries({ queryKey: listKey });
                queryClient.invalidateQueries({ queryKey: ['streaming', 'accountPlaylists'] });
            }}
            size="xs"
        />
    );
};

const useSidebarPlaylistItems = (scope: PlaylistFolderScope) => {
    const server = useCurrentServer();
    const sidebarPlaylistSorting = useSidebarPlaylistSorting();
    const filterRegex = useSidebarPlaylistListFilterRegex();
    const { nonLikedRows } = useAllOnlinePlaylists();

    const playlistsQuery = useQuery(
        playlistsQueries.list({
            query: {
                sortBy: PlaylistListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: server?.id,
        }),
    );

    const [playlistOrder, setPlaylistOrder] = useLocalStorage<string[]>({
        defaultValue: [],
        key: getPlaylistOrderKey(server.id, scope),
    });

    const playlists = playlistsQuery.data?.items;
    const items = useMemo(() => {
        let regex: null | RegExp = null;
        if (filterRegex) {
            try {
                regex = new RegExp(filterRegex, 'i');
            } catch {
                // Invalid regex, ignore filtering
            }
        }
        const filteredOnline =
            scope === 'owned' ? nonLikedRows.filter((pl) => !regex?.test(pl.name)) : [];
        if (!server?.type || !server?.username || !playlists) {
            return filteredOnline.length > 0 ? filteredOnline : playlists;
        }

        const scopedPlaylistItems = playlists.filter((playlist) => {
            const owned = !playlist.owner || playlist.owner === server.username;
            return owned === (scope === 'owned') && !regex?.test(playlist.name);
        });
        if (!sidebarPlaylistSorting || !playlistOrder) {
            return [...scopedPlaylistItems, ...filteredOnline];
        }

        // Apply saved order, include only playlists that still exist
        const idMap = new Map(scopedPlaylistItems.map((it) => [it.id, it]));
        const ordered = playlistOrder
            .map((id) => idMap.get(id))
            .filter((it): it is Playlist => it !== undefined);

        // Append any new items that weren't in saved order
        const saved = new Set(playlistOrder);
        const remaining = scopedPlaylistItems.filter((it) => !saved.has(it.id));
        const base = [...ordered, ...remaining];
        if (scope !== 'owned') return base;
        return [...base, ...filteredOnline];
    }, [
        nonLikedRows,
        playlists,
        scope,
        server.type,
        server.username,
        sidebarPlaylistSorting,
        playlistOrder,
        filterRegex,
    ]);

    const handleReorder = (
        sourceIds: string[],
        targetId: string,
        edge: 'bottom' | 'top' | null,
    ) => {
        if (!items || !edge) return;

        const next = reorderPlaylistIds(
            items.map((item) => item.id),
            sourceIds,
            targetId,
            edge,
        );
        if (next) setPlaylistOrder(next);
    };

    return { handleReorder, items };
};

const PlaylistActions = () => {
    const server = useCurrentServer();
    const { t } = useTranslation();
    return (
        <>
            <SidebarPlaylistRefreshButton />
            <ActionIcon
                icon="add"
                iconProps={{ size: 'lg' }}
                onClick={(e) => openCreatePlaylistModal(server, e)}
                size="xs"
                tooltip={{ label: t('action.createPlaylist') }}
                variant="subtle"
            />
        </>
    );
};

interface FolderActionsProps {
    expandedSet: Set<string>;
    setMany: ReturnType<typeof usePlaylistFolderState>['setMany'];
    view: ReturnType<typeof usePlaylistFolderViewState>;
}

const FolderActions = ({ expandedSet, setMany, view }: FolderActionsProps) => {
    const { t } = useTranslation();
    const paths = useMemo(
        () => (view.folderView === 'navigation' ? [] : collectFolderPaths(view.tree)),
        [view.folderView, view.tree],
    );
    const expanded = paths.every((path) => expandedSet.has(path));
    return (
        <Group className={styles.sectionActions} gap={2} wrap="nowrap">
            <PlaylistActions />
            {paths.length > 0 && (
                <ActionIcon
                    icon={expanded ? 'collapseAll' : 'expandAll'}
                    iconProps={{ size: 'lg' }}
                    onClick={(e) => {
                        e.stopPropagation();
                        setMany(paths, !expanded);
                    }}
                    size="xs"
                    tooltip={{
                        label: t(
                            expanded ? 'action.collapseAllFolders' : 'action.expandAllFolders',
                            { postProcess: 'sentenceCase' },
                        ),
                    }}
                    variant="subtle"
                />
            )}
            <ActionIcon
                component={Link}
                icon="list"
                iconProps={{ size: 'lg' }}
                onClick={(e) => e.stopPropagation()}
                size="xs"
                to={AppRoute.PLAYLISTS}
                tooltip={{ label: t('action.viewPlaylists') }}
                variant="subtle"
            />
        </Group>
    );
};

const PlaylistSection = ({ scope }: { scope: PlaylistFolderScope }) => {
    const { t } = useTranslation();
    const { handleReorder, items } = useSidebarPlaylistItems(scope);
    const allPlaylists = items ?? [];
    const view = usePlaylistFolderViewState(allPlaylists);
    const navigation = usePlaylistNavigationState();
    const { expandedSet, setMany, toggle } = usePlaylistFolderState(scope);
    const pending = useIsMutatingSidebarPlaylistFolderMove();
    const shared = scope === 'shared';
    const inNavigation = view.folderView === 'navigation' && navigation.pathStack.length > 0;
    if (shared && items?.length === 0) return null;
    const title = (
        <Group gap="xs" style={{ minWidth: 0 }} wrap="nowrap">
            {inNavigation && (
                <ActionIcon
                    icon="arrowLeftS"
                    iconProps={{ size: 'lg' }}
                    onClick={(e) => {
                        e.stopPropagation();
                        navigation.goUp();
                    }}
                    size="xs"
                    tooltip={{ label: t('common.back') }}
                    variant="subtle"
                />
            )}
            <Text className={styles.name} fw={500} variant={shared ? 'secondary' : undefined}>
                {inNavigation
                    ? navigation.currentName
                    : t(shared ? 'page.sidebar.shared' : 'page.sidebar.playlists')}
            </Text>
        </Group>
    );
    return (
        <Accordion.Item value={shared ? 'shared-playlists' : 'playlists'}>
            {shared ? (
                <Accordion.Control
                    component={motion.div}
                    role="button"
                    style={{ userSelect: 'none' }}
                >
                    {title}
                </Accordion.Control>
            ) : (
                <PlaylistRootAccordionControl allPlaylists={allPlaylists}>
                    <Group
                        className={styles.sectionHeader}
                        gap="xs"
                        justify="space-between"
                        wrap="nowrap"
                    >
                        {title}
                        <FolderActions expandedSet={expandedSet} setMany={setMany} view={view} />
                    </Group>
                </PlaylistRootAccordionControl>
            )}
            <Accordion.Panel className={styles.panel}>
                <LoadingOverlay pos="absolute" visible={pending} />
                <PlaylistFolderDragExpandProvider expandedSet={expandedSet} setMany={setMany}>
                    <PlaylistFolderViews
                        {...view}
                        allPlaylists={allPlaylists}
                        expandedSet={expandedSet}
                        navigation={navigation}
                        onContextMenu={handlePlaylistContextMenu}
                        onReorder={handleReorder}
                        onToggleFolder={toggle}
                    />
                </PlaylistFolderDragExpandProvider>
            </Accordion.Panel>
        </Accordion.Item>
    );
};

export const SidebarPlaylistList = () => <PlaylistSection scope="owned" />;
export const SidebarSharedPlaylistList = () => <PlaylistSection scope="shared" />;

const collapsedRows = ({ handleReorder, items }: ReturnType<typeof useSidebarPlaylistItems>) =>
    items?.map((item) => (
        <PlaylistRowButton
            iconOnly
            item={item}
            key={item.id}
            name={item.name}
            onContextMenu={handlePlaylistContextMenu}
            onReorder={handleReorder}
            to={item.id}
        />
    ));

export const CollapsedSidebarPlaylistList = () => {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(true);
    const isAddDragActive = useSidebarPlaylistAddDragMonitor();
    const owned = useSidebarPlaylistItems('owned');
    const shared = useSidebarPlaylistItems('shared');

    return (
        <SidebarPlaylistAddDragContext.Provider value={isAddDragActive}>
            <div className={styles.collapsedList}>
                <Divider mx="md" />
                <Link className={styles.collapsedHeader} to={AppRoute.PLAYLISTS}>
                    <Text
                        className={collapsedSidebarItemStyles.textWrapper}
                        fw="600"
                        isMuted
                        size="xs"
                    >
                        {t('page.sidebar.playlists')}
                    </Text>
                </Link>
                <Group gap="xs" justify="center" wrap="nowrap">
                    <ActionIcon
                        icon={isOpen ? 'arrowUpS' : 'arrowDownS'}
                        iconProps={{ size: 'lg' }}
                        onClick={() => setIsOpen((open) => !open)}
                        size="xs"
                        tooltip={{ label: t(isOpen ? 'common.collapse' : 'common.expand') }}
                        variant="subtle"
                    />
                </Group>
                <Group gap="xs" justify="center" wrap="nowrap">
                    <PlaylistActions />
                </Group>
                {isOpen && (
                    <>
                        {collapsedRows(owned)}
                        {shared.items && shared.items.length > 0 && <Divider mx="md" />}
                        {collapsedRows(shared)}
                    </>
                )}
            </div>
        </SidebarPlaylistAddDragContext.Provider>
    );
};

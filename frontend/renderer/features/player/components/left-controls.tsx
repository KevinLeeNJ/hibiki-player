import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';
import { shallow } from 'zustand/shallow';

import styles from './left-controls.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { useLibraryCover } from '/@/renderer/components/item-image/use-entity-cover';
import {
    JOINED_ARTISTS_MUTED_PROPS,
    JoinedArtists,
} from '/@/renderer/features/albums/components/joined-artists';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAppStore,
    useAppStoreActions,
    useFullScreenPlayerStore,
    useHotkeySettings,
    usePlayerSong,
    useSetFullScreenPlayerStore,
    useSidebarImageEnabled,
} from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';
import { Group } from '/@/shared/components/group/group';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { LibraryItem } from '/@/shared/types/domain-types';

export const LeftControls = () => {
    const { t } = useTranslation();
    const { setSideBar } = useAppStoreActions();
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const isFullScreenVisualizerExpanded = useFullScreenPlayerStore(
        (state) => state.visualizerExpanded,
    );
    const setFullScreenPlayerStore = useSetFullScreenPlayerStore();

    const { collapsed: sidebarCollapsed, image: sidebarImageShown } = useAppStore(
        (state) => ({
            collapsed: state.sidebar.collapsed,
            image: state.sidebar.image,
        }),
        shallow,
    );

    const currentSong = usePlayerSong();
    const { bindings } = useHotkeySettings();
    const sidebarImageEnabled = useSidebarImageEnabled();

    const hideImage = !sidebarCollapsed && sidebarImageEnabled && sidebarImageShown;
    const isSongDefined = Boolean(currentSong?.id);
    const cover = useLibraryCover(
        isSongDefined ? (currentSong ?? undefined) : undefined,
        LibraryItem.SONG,
        isSongDefined,
        'high',
    );
    const title = currentSong?.name;
    const artists = currentSong?.artists;

    const handleToggleFullScreenPlayer = (e?: KeyboardEvent | MouseEvent<HTMLElement>) => {
        // don't toggle if right click
        if (e && 'button' in e && e.button === 2) {
            return;
        }

        e?.stopPropagation();

        if (isFullScreenPlayerExpanded || isFullScreenVisualizerExpanded) {
            setFullScreenPlayerStore({
                expanded: false,
                visualizerExpanded: false,
                visualizerReturnToPlayer: false,
            });
        } else {
            setFullScreenPlayerStore({ expanded: true });
        }
    };

    const handleToggleSidebarImage = (e?: MouseEvent<HTMLButtonElement>) => {
        e?.stopPropagation();
        setSideBar({ image: true });
    };

    const handleToggleContextMenu = (e: MouseEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();

        if (!currentSong) {
            return;
        }

        ContextMenuController.call({
            cmd: { items: [currentSong], type: LibraryItem.SONG },
            event: e,
        });
    };

    const stopPropagation = (e?: MouseEvent) => e?.stopPropagation();

    useHotkeys([
        [
            bindings.toggleFullscreenPlayer.isGlobal ? '' : bindings.toggleFullscreenPlayer.hotkey,
            handleToggleFullScreenPlayer,
        ],
    ]);

    return (
        <div className={styles.leftControlsContainer}>
            <AnimatePresence initial={false}>
                {!hideImage && (
                    <motion.div
                        animate={{ opacity: 1, scale: 1, width: 78 }}
                        className={styles.imageWrapper}
                        exit={{ opacity: 0, scale: 0.88, width: 0 }}
                        initial={{ opacity: 0, scale: 0.88, width: 0 }}
                        key="playerbar-image-wrapper"
                        style={{ flexShrink: 0, overflow: 'hidden' }}
                        transition={{ duration: 0.34, ease: LIQUID_EASE }}
                    >
                        <motion.div
                            className={styles.image}
                            transition={{ duration: 0.22, ease: LIQUID_EASE }}
                            whileHover={{ scale: 1.05 }}
                        >
                            <button
                                aria-label={t('player.toggleFullscreenPlayer')}
                                className={styles.coverButton}
                                data-tour="playerbar-fullscreen"
                                onClick={handleToggleFullScreenPlayer}
                                onContextMenu={handleToggleContextMenu}
                                type="button"
                            >
                                <Tooltip label={t('player.toggleFullscreenPlayer')}>
                                    <ItemImage
                                        blurHash={currentSong?.blurHash}
                                        className={clsx(
                                            styles.playerbarImage,
                                            PlaybackSelectors.playerCoverArt,
                                        )}
                                        enableDebounce={false}
                                        enableViewport={false}
                                        explicitStatus={currentSong?.explicitStatus}
                                        fetchPriority="high"
                                        id={cover.id}
                                        itemType={LibraryItem.SONG}
                                        onError={cover.onError}
                                        serverId={currentSong?._serverId}
                                        src={cover.src}
                                        thumbHash={currentSong?.thumbHash}
                                        type="table"
                                    />
                                </Tooltip>
                            </button>
                            <AnimatePresence initial={false}>
                                {!sidebarCollapsed &&
                                    sidebarImageEnabled &&
                                    !isFullScreenPlayerExpanded &&
                                    !isFullScreenVisualizerExpanded && (
                                        <motion.div
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.75 }}
                                            initial={{ opacity: 0, scale: 0.75 }}
                                            key="sidebar-image-expand-button"
                                            style={{
                                                alignItems: 'flex-start',
                                                display: 'flex',
                                                inset: 0,
                                                justifyContent: 'flex-end',
                                                padding: '3px',
                                                pointerEvents: 'none',
                                                position: 'absolute',
                                                transformOrigin: 'top right',
                                            }}
                                            transition={{ duration: 0.2, ease: LIQUID_EASE }}
                                        >
                                            <ActionIcon
                                                className={styles.toggleButton}
                                                icon="arrowUpS"
                                                iconProps={{ size: 'sm' }}
                                                onClick={handleToggleSidebarImage}
                                                radius="xl"
                                                size="compact-xs"
                                                tooltip={{
                                                    label: t('common.expand'),
                                                    openDelay: 0,
                                                }}
                                            />
                                        </motion.div>
                                    )}
                            </AnimatePresence>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
            <div className={styles.metadataStack}>
                <div className={styles.lineItem} onClick={stopPropagation}>
                    <Group align="center" gap="xs" wrap="nowrap">
                        <Text
                            className={PlaybackSelectors.songTitle}
                            component={Link}
                            fw={500}
                            isLink
                            onContextMenu={handleToggleContextMenu}
                            overflow="hidden"
                            to={AppRoute.NOW_PLAYING}
                        >
                            {title || '—'}
                            {currentSong?.trackSubtitle && (
                                <Text component="span" isMuted size="sm">
                                    {' ('}
                                    {currentSong.trackSubtitle}
                                    {')'}
                                </Text>
                            )}
                        </Text>
                        {isSongDefined && (
                            <ActionIcon
                                aria-label={t('common.menu')}
                                icon="ellipsisVertical"
                                onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (currentSong) {
                                        ContextMenuController.call({
                                            cmd: {
                                                items: [currentSong],
                                                type: LibraryItem.SONG,
                                            },
                                            event: e,
                                        });
                                    }
                                }}
                                size="xs"
                                styles={{
                                    root: {
                                        '--ai-size-xs': '1.15rem',
                                    },
                                }}
                                variant="subtle"
                            />
                        )}
                    </Group>
                </div>
                <div
                    className={clsx(
                        styles.lineItem,
                        styles.secondary,
                        PlaybackSelectors.songArtist,
                    )}
                    onClick={stopPropagation}
                >
                    <JoinedArtists
                        artistName={currentSong?.artistName || ''}
                        artists={artists || []}
                        linkProps={{
                            ...JOINED_ARTISTS_MUTED_PROPS.linkProps,
                            size: 'md',
                        }}
                        rootTextProps={{
                            ...JOINED_ARTISTS_MUTED_PROPS.rootTextProps,
                            className: styles.joinedArtists,
                            size: 'md',
                        }}
                    />
                </div>
                <div
                    className={clsx(styles.lineItem, styles.secondary, PlaybackSelectors.songAlbum)}
                    onClick={stopPropagation}
                >
                    {currentSong?.albumId ? (
                        <Text
                            component={Link}
                            fw={500}
                            isLink
                            overflow="hidden"
                            size="md"
                            state={{ item: currentSong }}
                            to={generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                albumId: currentSong.albumId,
                            })}
                        >
                            {currentSong?.album || '—'}
                        </Text>
                    ) : (
                        <Text fw={500} overflow="hidden" size="md">
                            {currentSong?.album || '—'}
                        </Text>
                    )}
                </div>
            </div>
        </div>
    );
};

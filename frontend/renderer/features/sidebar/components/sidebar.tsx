import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { MouseEvent, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './sidebar.module.css';

import { useItemImageRequest } from '/@/renderer/components/item-image/item-image';
import { useLibraryCover } from '/@/renderer/components/item-image/use-entity-cover';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { ActionBar } from '/@/renderer/features/sidebar/components/action-bar';
import { SidebarCollectionList } from '/@/renderer/features/sidebar/components/sidebar-collection-list';
import { SidebarIcon } from '/@/renderer/features/sidebar/components/sidebar-icon';
import { SidebarItem } from '/@/renderer/features/sidebar/components/sidebar-item';
import {
    SidebarPlaylistAddDragContext,
    SidebarPlaylistList,
    SidebarSharedPlaylistList,
    useSidebarPlaylistAddDragMonitor,
} from '/@/renderer/features/sidebar/components/sidebar-playlist-list';
import { useTranslatedSidebarItems } from '/@/renderer/features/sidebar/utils/use-translated-sidebar-items';
import { preloadFullScreenPlayer } from '/@/renderer/layouts/default-layout/full-screen-overlay';
import {
    useAppStore,
    useAppStoreActions,
    useFullScreenPlayerStore,
    useGeneralSettings,
    useImagePlaceholderPriority,
    usePlayerSong,
    useSetFullScreenPlayerStore,
} from '/@/renderer/store';
import {
    useSidebarImageEnabled,
    useSidebarPlaylistList,
    useWindowSettings,
} from '/@/renderer/store/settings.store';
import { Accordion } from '/@/shared/components/accordion/accordion';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { ImageUnloader } from '/@/shared/components/image/image';
import { recordLoadedImage } from '/@/shared/components/image/image-cache-registry';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useImageHashUrl } from '/@/shared/hooks/use-image-hash-url';
import { ExplicitStatus, LibraryItem } from '/@/shared/types/domain-types';
import { Platform } from '/@/shared/types/types';

const SidebarPlaylistSection = () => {
    const isAddDragActive = useSidebarPlaylistAddDragMonitor();

    return (
        <SidebarPlaylistAddDragContext.Provider value={isAddDragActive}>
            <Divider my="xs" />
            <SidebarPlaylistList />
            <SidebarSharedPlaylistList />
        </SidebarPlaylistAddDragContext.Provider>
    );
};

export const Sidebar = () => {
    const { t } = useTranslation();

    const sidebarPlaylistList = useSidebarPlaylistList();
    const sidebarItemsWithRoute = useTranslatedSidebarItems();
    const { windowBarStyle } = useWindowSettings();
    const sidebarImageEnabled = useSidebarImageEnabled();
    const sidebarImageShown = useAppStore((state) => state.sidebar.image);
    const showImage = sidebarImageEnabled && sidebarImageShown;

    /* Library accordion: only items with a route (exclude Collections section) */
    const libraryItemsWithRoute = useMemo(
        () => sidebarItemsWithRoute.filter((item) => item.id !== 'Collections' && item.route),
        [sidebarItemsWithRoute],
    );

    const isCustomWindowBar =
        windowBarStyle === Platform.WINDOWS || windowBarStyle === Platform.MACOS;

    return (
        <div
            className={clsx(styles.container, {
                [styles.customBar]: isCustomWindowBar,
            })}
            id="left-sidebar"
        >
            <Group grow id="global-search-container" style={{ flexShrink: 0 }}>
                <ActionBar />
            </Group>
            <ScrollArea allowDragScroll className={styles.scrollArea}>
                <Accordion
                    classNames={{
                        content: styles.accordionContent,
                        control: styles.accordionControl,
                        item: styles.accordionItem,
                        root: styles.accordionRoot,
                    }}
                    defaultValue={['library', 'collections', 'playlists']}
                    multiple
                >
                    <Accordion.Item value="library">
                        <Accordion.Control>
                            <Text fw={500} variant="secondary">
                                {t('page.sidebar.myLibrary')}
                            </Text>
                        </Accordion.Control>
                        <Accordion.Panel>
                            {libraryItemsWithRoute.map((item) => {
                                return (
                                    <SidebarItem key={`sidebar-${item.route}`} to={item.route}>
                                        <Group gap="md">
                                            <SidebarIcon route={item.route} />
                                            {item.label}
                                        </Group>
                                    </SidebarItem>
                                );
                            })}
                        </Accordion.Panel>
                    </Accordion.Item>
                    <SidebarCollectionList />
                    {sidebarPlaylistList && <SidebarPlaylistSection />}
                </Accordion>
            </ScrollArea>
            <AnimatePresence initial={false}>
                {showImage && <SidebarImage key="sidebar-image" />}
            </AnimatePresence>
        </div>
    );
};

const SidebarImage = () => {
    const { t } = useTranslation();
    const { setSideBar } = useAppStoreActions();
    const currentSong = usePlayerSong();
    const { blurExplicitImages } = useGeneralSettings();

    const cover = useLibraryCover(
        currentSong ?? undefined,
        LibraryItem.SONG,
        Boolean(currentSong?.id),
        'high',
    );
    const imageRequest = useItemImageRequest({
        id: cover.id,
        imageUrl: cover.src,
        itemType: LibraryItem.SONG,
        priority: 'high',
        serverId: currentSong?._serverId,
        type: 'sidebar',
    });
    const imageUrl = imageRequest?.url;
    const imagePlaceholderPriority = useImagePlaceholderPriority();
    const songHashUrl = useImageHashUrl(
        currentSong?.thumbHash,
        currentSong?.blurHash,
        imagePlaceholderPriority,
    );

    const isSongDefined = Boolean(currentSong?.id);

    const setFullScreenPlayerStore = useSetFullScreenPlayerStore();
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const expandFullScreenPlayer = () => {
        setFullScreenPlayerStore({ expanded: !isFullScreenPlayerExpanded });
    };

    const handleToggleContextMenu = (e: MouseEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();

        if (!currentSong) {
            return;
        }

        if (isSongDefined && !isFullScreenPlayerExpanded) {
            ContextMenuController.call({
                cmd: { items: [currentSong!], type: LibraryItem.SONG },
                event: e,
            });
        }
    };

    return (
        <motion.div
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className={styles.imageContainer}
            exit={{ opacity: 0, scale: 0.94, y: 12 }}
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            key="sidebar-image"
            style={{ aspectRatio: 1, transformOrigin: 'bottom left' }}
            transition={{ duration: 0.34, ease: LIQUID_EASE }}
        >
            <button
                aria-label={t('player.toggleFullscreenPlayer')}
                className={styles.imageButton}
                data-tour="sidebar-fullscreen"
                onClick={expandFullScreenPlayer}
                onContextMenu={handleToggleContextMenu}
                onMouseEnter={() => void preloadFullScreenPlayer()}
                type="button"
            >
                <Tooltip label={t('player.toggleFullscreenPlayer')}>
                    {imageUrl ? (
                        <img
                            alt={currentSong?.name || ''}
                            className={clsx(styles.sidebarImage, {
                                [styles.censored]:
                                    currentSong?.explicitStatus === ExplicitStatus.EXPLICIT &&
                                    blurExplicitImages,
                            })}
                            loading="eager"
                            onError={cover.onError}
                            onLoad={() => {
                                if (imageRequest) {
                                    recordLoadedImage({
                                        assetKey: imageRequest.assetKey,
                                        cacheKey: imageRequest.cacheKey,
                                        size: imageRequest.size,
                                        url: imageRequest.url,
                                    });
                                }
                            }}
                            src={imageUrl}
                            style={
                                songHashUrl
                                    ? {
                                          backgroundImage: `url(${songHashUrl})`,
                                          backgroundPosition: 'center',
                                          backgroundSize: 'cover',
                                      }
                                    : undefined
                            }
                        />
                    ) : (
                        <ImageUnloader icon="emptySongImage" />
                    )}
                </Tooltip>
            </button>
            <ActionIcon
                className={styles.collapseImageButton}
                icon="arrowDownS"
                iconProps={{
                    size: 'lg',
                }}
                onClick={(e) => {
                    e.stopPropagation();
                    setSideBar({ image: false });
                }}
                opacity={0.8}
                radius="md"
                style={{
                    cursor: 'default',
                    position: 'absolute',
                    right: '1rem',
                    top: '1rem',
                }}
                tooltip={{
                    label: t('common.collapse'),
                    openDelay: 500,
                }}
            />
        </motion.div>
    );
};

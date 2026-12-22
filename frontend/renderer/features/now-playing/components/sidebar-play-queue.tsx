import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { Pane, SplitPane, usePersistence } from 'react-split-pane';

import styles from './sidebar-play-queue.module.css';

import { ItemListHandle } from '/@/renderer/components/item-list/types';
import { Lyrics } from '/@/renderer/features/lyrics/lyrics';
import { PlayQueue } from '/@/renderer/features/now-playing/components/play-queue';
import { PlayQueueListControls } from '/@/renderer/features/now-playing/components/play-queue-list-controls';
import { isDesktop } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useFullScreenPlayerStore,
    useSettingsStoreActions,
    useShowLyricsInSidebar,
    useShowQueueInSidebar,
    useSidebarPanelOrder,
    useWindowSettings,
} from '/@/renderer/store';
import { ActionIcon, ActionIconGroup } from '/@/shared/components/action-icon/action-icon';
import { Flex } from '/@/shared/components/flex/flex';
import { Stack } from '/@/shared/components/stack/stack';
import { ItemListKey, Platform } from '/@/shared/types/types';

type SidebarPanelType = 'lyrics' | 'queue';

export function useSidebarPanels(): SidebarPanelType[] {
    const location = useLocation();
    const showLyricsInSidebar = useShowLyricsInSidebar();
    const showQueueInSidebar = useShowQueueInSidebar();
    const sidebarPanelOrder = useSidebarPanelOrder();

    return useMemo(() => {
        const showQueue = showQueueInSidebar && location.pathname !== AppRoute.NOW_PLAYING;

        return sidebarPanelOrder.filter((panel): panel is SidebarPanelType => {
            if (panel === 'queue') return showQueue;
            if (panel === 'lyrics') return showLyricsInSidebar;
            return false;
        });
    }, [location.pathname, showLyricsInSidebar, showQueueInSidebar, sidebarPanelOrder]);
}

export const SidebarPlayQueue = () => {
    const tableRef = useRef<ItemListHandle | null>(null);
    const [search, setSearch] = useState<string | undefined>(undefined);
    const location = useLocation();
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const [shouldRender, setShouldRender] = useState(!isFullScreenPlayerExpanded);
    const showLyricsInSidebar = useShowLyricsInSidebar();
    const showQueueInSidebar = useShowQueueInSidebar();
    const { windowBarStyle } = useWindowSettings();
    const showPanel = showLyricsInSidebar;
    const showQueue = showQueueInSidebar && location.pathname !== AppRoute.NOW_PLAYING;
    const orderedPanels = useSidebarPanels();

    const shouldAddTopMargin = isDesktop() && windowBarStyle === Platform.WEB;

    useEffect(() => {
        if (isFullScreenPlayerExpanded) {
            // Immediately hide when fullscreen player opens
            setShouldRender(false);
            return undefined;
        } else {
            // Wait briefly before re-rendering when fullscreen player closes to keep exit smooth
            const timeoutId = setTimeout(() => {
                setShouldRender(true);
            }, 180);

            return () => {
                clearTimeout(timeoutId);
            };
        }
    }, [isFullScreenPlayerExpanded]);

    const [defaultLayout, onLayoutChange] = usePersistence({
        debounce: 300,
        key: 'sidebar-play-queue-container',
        storage: localStorage,
    });

    const renderPanel = (panelType: SidebarPanelType) => {
        if (panelType === 'queue') {
            return (
                <Stack gap={0} h="100%" w="100%">
                    <PlayQueueListControls
                        handleSearch={setSearch}
                        searchTerm={search}
                        tableRef={tableRef}
                        type={ItemListKey.SIDE_QUEUE}
                    />
                    <div className={styles.playQueueSection}>
                        <PlayQueue
                            listKey={ItemListKey.SIDE_QUEUE}
                            ref={tableRef}
                            searchTerm={search}
                        />
                    </div>
                </Stack>
            );
        }

        if (panelType === 'lyrics') {
            return <LyricsPanel />;
        }

        return null;
    };

    const getPanelSize = useCallback(
        (panelType: SidebarPanelType, index: number) => {
            // Queue panel should always autofit
            if (panelType === 'queue') {
                return undefined;
            }

            const hasQueue = orderedPanels.includes('queue');

            // Without a queue to absorb remaining space, fill the sidebar height
            if (!hasQueue) {
                if (orderedPanels.length === 1 || index === orderedPanels.length - 1) {
                    return undefined;
                }

                if (
                    defaultLayout &&
                    Array.isArray(defaultLayout) &&
                    defaultLayout[index] !== undefined
                ) {
                    return defaultLayout[index];
                }

                return 100;
            }

            // If defaultLayout exists and has saved sizes, use them
            if (
                defaultLayout &&
                Array.isArray(defaultLayout) &&
                defaultLayout[index] !== undefined
            ) {
                return defaultLayout[index];
            }

            // Calculate default sizes for non-queue panels based on order
            const nonQueuePanels = orderedPanels.filter((p) => p !== 'queue');
            const nonQueueCount = nonQueuePanels.length;

            if (nonQueueCount === 0) {
                return undefined;
            }

            // If only one non-queue panel, give it a default size
            if (nonQueueCount === 1) {
                return 100;
            }

            // If multiple non-queue panels, distribute sizes evenly
            // First non-queue panel gets a size, others get undefined to share remaining
            const nonQueueIndex = orderedPanels.slice(0, index).filter((p) => p !== 'queue').length;
            if (nonQueueIndex === 0) {
                // First non-queue panel gets a default size
                return 100;
            }

            // Other non-queue panels autofit
            return undefined;
        },
        [defaultLayout, orderedPanels],
    );

    // Unmount when fullscreen player is open
    if (!shouldRender) {
        return null;
    }

    return (
        <Stack gap={0} h="100%" id="sidebar-play-queue-container" pos="relative" w="100%">
            {shouldAddTopMargin && <div className={styles.draggableRegion} />}
            {showPanel ? (
                orderedPanels.length === 1 ? (
                    <div className={styles.panelsContainer}>{renderPanel(orderedPanels[0])}</div>
                ) : (
                    <SplitPane
                        className={styles.panelsContainer}
                        direction="vertical"
                        dividerClassName={styles.resizeHandle}
                        onResize={onLayoutChange}
                    >
                        {orderedPanels.map((panel, index) => (
                            <Pane key={panel} size={getPanelSize(panel, index)}>
                                {renderPanel(panel)}
                            </Pane>
                        ))}
                    </SplitPane>
                )
            ) : (
                showQueue && (
                    <Stack className={styles.queueOnly} gap={0} w="100%">
                        <PlayQueueListControls
                            handleSearch={setSearch}
                            searchTerm={search}
                            tableRef={tableRef}
                            type={ItemListKey.SIDE_QUEUE}
                        />
                        <Flex className={styles.queueOnlyContent} direction="column">
                            <div className={styles.playQueueSection}>
                                <PlayQueue
                                    listKey={ItemListKey.SIDE_QUEUE}
                                    ref={tableRef}
                                    searchTerm={search}
                                />
                            </div>
                        </Flex>
                    </Stack>
                )
            )}
        </Stack>
    );
};

const PanelReorderControls = ({ panelType }: { panelType: 'lyrics' }) => {
    const { t } = useTranslation();
    const { setSettings } = useSettingsStoreActions();
    const sidebarPanelOrder = useSidebarPanelOrder();

    const currentIndex = sidebarPanelOrder.indexOf(panelType);
    const canMoveUp = currentIndex > 0;
    const canMoveDown = currentIndex < sidebarPanelOrder.length - 1;

    const handleMoveUp = useCallback(() => {
        if (!canMoveUp) return;

        const newOrder = [...sidebarPanelOrder];
        const targetIndex = currentIndex - 1;

        [newOrder[currentIndex], newOrder[targetIndex]] = [
            newOrder[targetIndex],
            newOrder[currentIndex],
        ];

        setSettings({
            general: {
                sidebarPanelOrder: newOrder,
            },
        });
    }, [canMoveUp, currentIndex, sidebarPanelOrder, setSettings]);

    const handleMoveDown = useCallback(() => {
        if (!canMoveDown) return;

        const newOrder = [...sidebarPanelOrder];
        [newOrder[currentIndex], newOrder[currentIndex + 1]] = [
            newOrder[currentIndex + 1],
            newOrder[currentIndex],
        ];

        setSettings({
            general: {
                sidebarPanelOrder: newOrder,
            },
        });
    }, [canMoveDown, currentIndex, sidebarPanelOrder, setSettings]);

    const handleClose = useCallback(() => {
        setSettings({
            general: {
                showLyricsInSidebar: false,
            },
        });
    }, [setSettings]);

    return (
        <div className={styles.panelReorderControls}>
            <ActionIconGroup>
                <ActionIcon
                    disabled={!canMoveUp}
                    icon="arrowUp"
                    iconProps={{ size: 'sm' }}
                    onClick={handleMoveUp}
                    size="xs"
                    tooltip={{
                        label: t('action.moveUp'),
                    }}
                    variant="subtle"
                />
                <ActionIcon
                    disabled={!canMoveDown}
                    icon="arrowDown"
                    iconProps={{ size: 'sm' }}
                    onClick={handleMoveDown}
                    size="xs"
                    tooltip={{
                        label: t('action.moveDown'),
                    }}
                    variant="subtle"
                />
                <ActionIcon
                    icon="x"
                    iconProps={{ size: 'sm' }}
                    onClick={handleClose}
                    size="xs"
                    tooltip={{
                        label: t('common.close'),
                    }}
                    variant="subtle"
                />
            </ActionIconGroup>
        </div>
    );
};

const LyricsPanel = () => {
    return (
        <div className={styles.lyricsSection}>
            <PanelReorderControls panelType="lyrics" />
            <Lyrics fadeOutNoLyricsMessage={false} settingsKey="sidebar" />
        </div>
    );
};

import { useLocation } from 'react-router';

import { useSidebarPanels } from '/@/renderer/features/now-playing/components/sidebar-play-queue';
import { AppRoute } from '/@/renderer/router/routes';
import { SideQueueType, useSideQueueType } from '/@/renderer/store';
import { useFullScreenPlayerOverlayState } from '/@/renderer/store/full-screen-player.store';

export interface PlayerbarControlVisibility {
    showLyricsButton: boolean;
    showQueueButton: boolean;
    showSidebarImageExpandButton: boolean;
}

export interface PlayerbarControlVisibilityInput {
    isFullScreenPlayerExpanded: boolean;
    pathname: string;
    sidebarPanelCount: number;
    sideQueueType: SideQueueType;
}

/**
 * Determines which bottom-bar controls remain active without duplicating or conflicting with
 * fullscreen overlays or the dedicated /now-playing queue route.
 */
export function getPlayerbarControlVisibility({
    isFullScreenPlayerExpanded,
    pathname,
    sidebarPanelCount,
    sideQueueType,
}: PlayerbarControlVisibilityInput): PlayerbarControlVisibility {
    return {
        showLyricsButton: !isFullScreenPlayerExpanded,
        showQueueButton:
            !isFullScreenPlayerExpanded &&
            (sideQueueType === 'sideQueue'
                ? sidebarPanelCount > 0
                : pathname !== AppRoute.NOW_PLAYING),
        showSidebarImageExpandButton: !isFullScreenPlayerExpanded,
    };
}

/**
 * Fullscreen list configuration only applies when a song table tab (Queue or Related) is active.
 */
export function shouldShowFullscreenListConfig(activeTab: string): boolean {
    return activeTab === 'queue' || activeTab === 'related';
}

export function usePlayerbarControlVisibility(): PlayerbarControlVisibility {
    const { pathname } = useLocation();
    const { expanded: isFullScreenPlayerExpanded } = useFullScreenPlayerOverlayState();
    const sideQueueType = useSideQueueType();
    const sidebarPanels = useSidebarPanels();

    return getPlayerbarControlVisibility({
        isFullScreenPlayerExpanded,
        pathname,
        sidebarPanelCount: sidebarPanels.length,
        sideQueueType,
    });
}

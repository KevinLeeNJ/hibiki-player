import { describe, expect, it, vi } from 'vitest';

vi.mock('react-router', () => ({ useLocation: () => ({ pathname: '/' }) }));
vi.mock('/@/renderer/features/now-playing/components/sidebar-play-queue', () => ({
    useSidebarPanels: () => [],
}));
vi.mock('/@/renderer/store', () => ({ useSideQueueType: () => 'sideQueue' }));
vi.mock('/@/renderer/store/full-screen-player.store', () => ({
    useFullScreenPlayerOverlayState: () => ({ expanded: false, visualizerExpanded: false }),
}));

import {
    getPlayerbarControlVisibility,
    shouldShowFullscreenListConfig,
} from '/@/renderer/features/player/hooks/use-playerbar-control-visibility';
import { AppRoute } from '/@/renderer/router/routes';

describe('getPlayerbarControlVisibility', () => {
    it('shows lyrics, queue, and sidebar image expand in normal browsing state', () => {
        expect(
            getPlayerbarControlVisibility({
                isFullScreenPlayerExpanded: false,
                isFullScreenVisualizerExpanded: false,
                pathname: AppRoute.HOME,
                sidebarPanelCount: 1,
                sideQueueType: 'sideQueue',
            }),
        ).toEqual({
            showLyricsButton: true,
            showQueueButton: true,
            showSidebarImageExpandButton: true,
        });
    });

    it('hides lyrics, queue, and sidebar image expand when fullscreen player is open', () => {
        expect(
            getPlayerbarControlVisibility({
                isFullScreenPlayerExpanded: true,
                isFullScreenVisualizerExpanded: false,
                pathname: AppRoute.HOME,
                sidebarPanelCount: 1,
                sideQueueType: 'sideQueue',
            }),
        ).toEqual({
            showLyricsButton: false,
            showQueueButton: false,
            showSidebarImageExpandButton: false,
        });
    });

    it('keeps lyrics visible but hides queue and sidebar expand when fullscreen visualizer is open', () => {
        expect(
            getPlayerbarControlVisibility({
                isFullScreenPlayerExpanded: false,
                isFullScreenVisualizerExpanded: true,
                pathname: AppRoute.HOME,
                sidebarPanelCount: 1,
                sideQueueType: 'sideQueue',
            }),
        ).toEqual({
            showLyricsButton: true,
            showQueueButton: false,
            showSidebarImageExpandButton: false,
        });
    });

    it('hides queue button on /now-playing when no other sidebar panels are enabled', () => {
        expect(
            getPlayerbarControlVisibility({
                isFullScreenPlayerExpanded: false,
                isFullScreenVisualizerExpanded: false,
                pathname: AppRoute.NOW_PLAYING,
                sidebarPanelCount: 0,
                sideQueueType: 'sideQueue',
            }),
        ).toEqual({
            showLyricsButton: true,
            showQueueButton: false,
            showSidebarImageExpandButton: true,
        });
    });

    it('keeps sidebar toggle visible on /now-playing when lyrics/visualizer sidebar panels are enabled', () => {
        expect(
            getPlayerbarControlVisibility({
                isFullScreenPlayerExpanded: false,
                isFullScreenVisualizerExpanded: false,
                pathname: AppRoute.NOW_PLAYING,
                sidebarPanelCount: 1,
                sideQueueType: 'sideQueue',
            }),
        ).toEqual({
            showLyricsButton: true,
            showQueueButton: true,
            showSidebarImageExpandButton: true,
        });
    });

    it('hides popover queue button on /now-playing in sideDrawerQueue mode', () => {
        expect(
            getPlayerbarControlVisibility({
                isFullScreenPlayerExpanded: false,
                isFullScreenVisualizerExpanded: false,
                pathname: AppRoute.NOW_PLAYING,
                sidebarPanelCount: 0,
                sideQueueType: 'sideDrawerQueue',
            }),
        ).toEqual({
            showLyricsButton: true,
            showQueueButton: false,
            showSidebarImageExpandButton: true,
        });
    });

    it('hides queue button on non-now-playing routes in sideQueue mode when all sidebar panels are disabled', () => {
        expect(
            getPlayerbarControlVisibility({
                isFullScreenPlayerExpanded: false,
                isFullScreenVisualizerExpanded: false,
                pathname: AppRoute.HOME,
                sidebarPanelCount: 0,
                sideQueueType: 'sideQueue',
            }),
        ).toEqual({
            showLyricsButton: true,
            showQueueButton: false,
            showSidebarImageExpandButton: true,
        });
    });
});

describe('shouldShowFullscreenListConfig', () => {
    it.each([
        ['queue', true],
        ['related', true],
        ['lyrics', false],
        ['visualizer', false],
        ['', false],
    ])('returns %s for activeTab=%s', (tab, expected) => {
        expect(shouldShowFullscreenListConfig(tab)).toBe(expected);
    });
});

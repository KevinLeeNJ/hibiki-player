// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useIsLocalVisualizerSurfaceVisible } from './use-is-local-visualizer-surface-visible';

const settings = vi.hoisted(() => ({
    activeTab: '',
    desktop: false,
    expanded: false,
    rightExpanded: true,
    visible: true,
    webAudio: false,
}));
vi.mock('is-electron', () => ({ default: () => settings.desktop }));
vi.mock('/@/renderer/hooks/use-is-mobile', () => ({ useIsMobile: () => false }));
vi.mock('/@/renderer/store', () => ({
    useAppStore: (select: (state: { sidebar: { rightExpanded: boolean } }) => boolean) =>
        select({ sidebar: { rightExpanded: settings.rightExpanded } }),
    useFullScreenPlayerStore: () => ({
        activeTab: settings.activeTab,
        expanded: settings.expanded,
        visualizerExpanded: false,
    }),
    useSettingsStore: (select: (state: { playback: { webAudio: boolean } }) => boolean) =>
        select({ playback: { webAudio: settings.webAudio } }),
    useShowVisualizerInSidebar: () => settings.visible,
    useSideQueueType: () => 'sideQueue',
}));

afterEach(cleanup);

it('keeps the desktop visualizer available with a saved Web Audio opt-out', () => {
    settings.desktop = true;
    settings.webAudio = false;
    settings.visible = true;
    const { rerender, result } = renderHook(useIsLocalVisualizerSurfaceVisible);
    expect(result.current).toBe(true);

    settings.visible = false;
    rerender();
    expect(result.current).toBe(false);
});

it('respects the Web Audio setting in the browser', () => {
    settings.desktop = false;
    settings.visible = true;
    settings.webAudio = false;
    const { rerender, result } = renderHook(useIsLocalVisualizerSurfaceVisible);
    expect(result.current).toBe(false);

    settings.webAudio = true;
    rerender();
    expect(result.current).toBe(true);
});

it('stops capturing on full-screen exit with the visualizer enabled in a collapsed sidebar', () => {
    settings.desktop = true;
    settings.visible = true;
    settings.rightExpanded = false;
    settings.expanded = true;
    settings.activeTab = 'visualizer';
    const { rerender, result } = renderHook(useIsLocalVisualizerSurfaceVisible);
    expect(result.current).toBe(true);

    settings.expanded = false;
    rerender();
    expect(result.current).toBe(false);

    settings.rightExpanded = true;
    rerender();
    expect(result.current).toBe(true);

    settings.expanded = true;
    settings.activeTab = 'lyrics';
    rerender();
    expect(result.current).toBe(false);
});

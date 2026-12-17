// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useIsLocalVisualizerSurfaceVisible } from '/@/renderer/features/player/hooks/use-is-local-visualizer-surface-visible';

const settings = vi.hoisted(() => ({
    activeTab: '',
    desktop: false,
    expanded: false,
    rightExpanded: true,
    visible: true,
    webAudio: false,
}));
vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => settings.desktop,
    };
});
vi.mock('/@/renderer/hooks/use-is-mobile', () => ({ useIsMobile: () => false }));
vi.mock('/@/renderer/store', () => ({
    useAppStore: (select: (state: { sidebar: { rightExpanded: boolean } }) => boolean) =>
        select({ sidebar: { rightExpanded: settings.rightExpanded } }),
    useFullScreenPlayerStore: (
        select?: (state: {
            activeTab: string;
            expanded: boolean;
            visualizerExpanded: boolean;
        }) => unknown,
    ) => {
        const state = {
            activeTab: settings.activeTab,
            expanded: settings.expanded,
            visualizerExpanded: false,
        };
        return select ? select(state) : state;
    },
    useSettingsStore: (select: (state: { playback: { webAudio: boolean } }) => boolean) =>
        select({ playback: { webAudio: settings.webAudio } }),
    useShowVisualizerInSidebar: () => settings.visible,
    useSideQueueType: () => 'sideQueue',
}));

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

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

it('pauses visualizer capture when the document is hidden', () => {
    let hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    settings.desktop = true;
    settings.visible = true;
    settings.rightExpanded = true;
    settings.expanded = false;

    const { result } = renderHook(useIsLocalVisualizerSurfaceVisible);
    expect(result.current).toBe(true);

    hidden = true;
    act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe(false);
});

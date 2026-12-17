// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MainContent } from '/@/renderer/layouts/default-layout/main-content';

const fullScreenState = vi.hoisted(() => ({
    expanded: false,
    visualizerExpanded: false,
}));

vi.mock('motion/react', () => ({
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('react-router', () => ({
    Outlet: () => <div data-testid="outlet" />,
}));

vi.mock('/@/renderer/components/item-list/expanded-list-container', () => ({
    ExpandedListContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/renderer/components/item-list/expanded-list-item', () => ({
    ExpandedListItem: () => null,
}));

vi.mock('/@/renderer/layouts/default-layout/full-screen-overlay', () => ({
    FullScreenOverlay: () => null,
}));

vi.mock('/@/renderer/layouts/default-layout/full-screen-visualizer-overlay', () => ({
    FullScreenVisualizerOverlay: () => null,
}));

vi.mock('/@/renderer/layouts/default-layout/left-sidebar', () => ({
    LeftSidebar: () => <div data-testid="left-sidebar" />,
}));

vi.mock('/@/renderer/layouts/default-layout/right-sidebar', () => ({
    RightSidebar: () => <div data-testid="right-sidebar" />,
}));

vi.mock('/@/renderer/store', () => ({
    useAppStore: (
        selector: (s: { sidebar: { leftWidth: string; rightWidth: string } }) => unknown,
    ) => selector({ sidebar: { leftWidth: '280px', rightWidth: '300px' } }),
    useAppStoreActions: () => ({ setSideBar: vi.fn() }),
    useFullScreenPlayerStore: (
        selector: (s: { expanded: boolean; visualizerExpanded: boolean }) => unknown,
    ) => selector(fullScreenState),
    useGlobalExpanded: () => null,
}));

vi.mock('/@/renderer/utils', () => ({
    constrainRightSidebarWidth: (w: number) => w,
    constrainSidebarWidth: (w: number) => w,
}));

vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => null,
}));

describe('MainContent fullscreen occlusion culling', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        fullScreenState.expanded = false;
        fullScreenState.visualizerExpanded = false;
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('hides the underlying shell immediately on open, marks it occluded after the transition, and clears both immediately on close', () => {
        const { container, rerender } = render(<MainContent />);
        const getShell = () =>
            container.querySelector('[data-testid="left-sidebar"]')?.parentElement;

        expect(getShell()?.getAttribute('data-hidden')).toBeNull();
        expect(getShell()?.getAttribute('data-occluded')).toBeNull();

        fullScreenState.expanded = true;
        rerender(<MainContent />);
        expect(getShell()?.getAttribute('data-hidden')).toBe('true');
        expect(getShell()?.getAttribute('data-occluded')).toBeNull();

        act(() => {
            vi.advanceTimersByTime(260);
        });
        expect(getShell()?.getAttribute('data-hidden')).toBe('true');
        expect(getShell()?.getAttribute('data-occluded')).toBe('true');

        fullScreenState.expanded = false;
        rerender(<MainContent />);
        expect(getShell()?.getAttribute('data-hidden')).toBeNull();
        expect(getShell()?.getAttribute('data-occluded')).toBeNull();
    });
});

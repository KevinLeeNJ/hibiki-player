// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { SharedFullscreenPlayerSettings } from '/@/renderer/features/player/components/shared-full-screen-player-settings';

const state = vi.hoisted(() => ({ activeTab: 'queue', modalsOpen: true, setStore: vi.fn() }));
vi.mock('@mantine/modals', () => ({
    openContextModal: vi.fn(),
    useModals: () => ({ modals: state.modalsOpen ? [{}] : [] }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-router', () => ({ useLocation: () => ({ pathname: '/' }) }));
vi.mock('motion/react', () => ({
    AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
    motion: {
        div: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    },
}));
vi.mock('/@/renderer/features/now-playing/components/sidebar-play-queue', () => ({
    useSidebarPanels: () => [],
}));
vi.mock('/@/renderer/components/item-list/item-table-list/default-columns', () => ({
    SONG_TABLE_COLUMNS: [],
}));
vi.mock('/@/renderer/features/shared/components/list-config-menu', () => ({
    ListConfigMenu: () => <div data-testid="list-config-menu" />,
    SONG_DISPLAY_TYPES: [],
}));
vi.mock('/@/renderer/store', () => ({
    useAppStore: () => false,
    useFullScreenPlayerStore: () => ({ activeTab: state.activeTab, expanded: true }),
    useFullScreenPlayerStoreActions: () => ({ setStore: state.setStore }),
    useSideQueueType: () => 'sideQueue',
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({ ActionIcon: () => null }));

beforeEach(() => {
    state.activeTab = 'queue';
    state.modalsOpen = true;
    state.setStore.mockReset();
});

afterEach(cleanup);

it('keeps the player expanded when Escape is used to dismiss settings', () => {
    const view = render(<SharedFullscreenPlayerSettings />);
    fireEvent.keyDown(document.documentElement, { code: 'Escape', key: 'Escape' });
    expect(state.setStore).not.toHaveBeenCalled();

    state.modalsOpen = false;
    view.rerender(<SharedFullscreenPlayerSettings />);
    fireEvent.keyDown(document.documentElement, { code: 'Escape', key: 'Escape' });
    expect(state.setStore).toHaveBeenCalledWith(expect.objectContaining({ expanded: false }));
});

it.each(['queue', 'related'])('shows ListConfigMenu when activeTab is %s', (tab) => {
    state.activeTab = tab;
    render(<SharedFullscreenPlayerSettings />);
    expect(screen.getByTestId('list-config-menu')).toBeTruthy();
});

it.each(['lyrics', 'visualizer', ''])('hides ListConfigMenu when activeTab is %s', (tab) => {
    state.activeTab = tab;
    render(<SharedFullscreenPlayerSettings />);
    expect(screen.queryByTestId('list-config-menu')).toBeNull();
});

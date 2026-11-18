// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SharedFullscreenPlayerSettings } from './shared-full-screen-player-settings';

const state = vi.hoisted(() => ({ modalsOpen: true, setStore: vi.fn() }));
vi.mock('@mantine/modals', () => ({
    openContextModal: vi.fn(),
    useModals: () => ({ modals: state.modalsOpen ? [{}] : [] }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/components/item-list/item-table-list/default-columns', () => ({
    SONG_TABLE_COLUMNS: [],
}));
vi.mock('/@/renderer/features/shared/components/list-config-menu', () => ({
    ListConfigMenu: () => null,
    SONG_DISPLAY_TYPES: [],
}));
vi.mock('/@/renderer/store', () => ({
    useAppStore: () => false,
    useFullScreenPlayerStore: () => ({ expanded: true }),
    useFullScreenPlayerStoreActions: () => ({ setStore: state.setStore }),
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({ ActionIcon: () => null }));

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

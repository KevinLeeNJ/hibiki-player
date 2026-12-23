// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';

const state = vi.hoisted(() => ({
    bindings: {
        globalSearch: { allowGlobal: false, hotkey: 'mod+k', isGlobal: false },
        playPause: { allowGlobal: true, hotkey: 'space', isGlobal: false },
        rate5: { allowGlobal: false, hotkey: '', isGlobal: false },
    },
    setSettings: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, opts?: { context?: string }) =>
            opts?.context ? `${key}_${opts.context}` : key,
    }),
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => null,
    isDesktop: () => true,
}));
vi.mock('/@/renderer/store', () => ({
    BindingActions: {
        BROWSER_BACK: 'browserBack',
        BROWSER_FORWARD: 'browserForward',
        FAVORITE_CURRENT_ADD: 'favoriteCurrentAdd',
        FAVORITE_CURRENT_REMOVE: 'favoriteCurrentRemove',
        FAVORITE_CURRENT_TOGGLE: 'favoriteCurrentToggle',
        FAVORITE_PREVIOUS_ADD: 'favoritePreviousAdd',
        FAVORITE_PREVIOUS_REMOVE: 'favoritePreviousRemove',
        FAVORITE_PREVIOUS_TOGGLE: 'favoritePreviousToggle',
        GLOBAL_SEARCH: 'globalSearch',
        LIST_NAVIGATE_TO_PAGE: 'listNavigateToPage',
        LIST_PLAY_DEFAULT: 'listPlayDefault',
        LIST_PLAY_LAST: 'listPlayLast',
        LIST_PLAY_NEXT: 'listPlayNext',
        LIST_PLAY_NOW: 'listPlayNow',
        LIST_SHOW_PLAYING_SONG: 'listShowPlayingSong',
        LOCAL_SEARCH: 'localSearch',
        MUTE: 'volumeMute',
        NAVIGATE_HOME: 'navigateHome',
        NEXT: 'next',
        NEXT_ALBUM: 'nextAlbum',
        PAUSE: 'pause',
        PLAY: 'play',
        PLAY_PAUSE: 'playPause',
        PREVIOUS: 'previous',
        PREVIOUS_ALBUM: 'previousAlbum',
        RATE_0: 'rate0',
        RATE_1: 'rate1',
        RATE_2: 'rate2',
        RATE_3: 'rate3',
        RATE_4: 'rate4',
        RATE_5: 'rate5',
        SHUFFLE: 'toggleShuffle',
        SKIP_BACKWARD: 'skipBackward',
        SKIP_FORWARD: 'skipForward',
        STOP: 'stop',
        TOGGLE_FULLSCREEN_PLAYER: 'toggleFullscreenPlayer',
        TOGGLE_QUEUE: 'toggleQueue',
        TOGGLE_REPEAT: 'toggleRepeat',
        VOLUME_DOWN: 'volumeDown',
        VOLUME_UP: 'volumeUp',
        ZOOM_IN: 'zoomIn',
        ZOOM_OUT: 'zoomOut',
    },
    useHotkeySettings: () => ({ bindings: state.bindings }),
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));
vi.mock('/@/renderer/features/settings/components/primitives/setting-card', () => ({
    SettingCard: ({ children, title }: { children: ReactNode; title?: string }) => (
        <section>
            {title && <h3>{title}</h3>}
            {children}
        </section>
    ),
}));
vi.mock('/@/renderer/features/settings/components/primitives/collapsible-advanced', () => ({
    CollapsibleAdvanced: ({ children, label }: { children: ReactNode; label: string }) => (
        <section data-testid="ratings-disclosure">
            <span>{label}</span>
            {children}
        </section>
    ),
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: ({
        'data-testid': testId,
        onClick,
    }: {
        'data-testid'?: string;
        onClick?: () => void;
    }) => (
        <button data-testid={testId} onClick={onClick} type="button">
            x
        </button>
    ),
}));
vi.mock('/@/shared/components/checkbox/checkbox', () => ({
    Checkbox: ({
        checked,
        onChange,
    }: {
        checked?: boolean;
        onChange?: (e: { currentTarget: { checked: boolean } }) => void;
    }) => (
        <input
            checked={Boolean(checked)}
            onChange={(e) => onChange?.({ currentTarget: { checked: e.currentTarget.checked } })}
            type="checkbox"
        />
    ),
}));
vi.mock('/@/shared/components/icon/icon', () => ({ Icon: () => null }));

import { HotkeyManagerSettings } from '/@/renderer/features/settings/components/hotkeys/hotkey-manager-settings';

describe('HotkeyManagerSettings', () => {
    beforeEach(() => {
        useSettingSearchStore.setState({ search: '' });
        state.setSettings.mockReset();
    });

    afterEach(cleanup);

    it('renders dynamically translated grouped hotkeys with column headers and collapsible ratings', () => {
        render(<HotkeyManagerSettings />);

        expect(screen.getByText('setting.hotkeyGroups.playback')).toBeTruthy();
        expect(screen.getByText('setting.hotkeyGroups.navigation')).toBeTruthy();
        expect(screen.getByTestId('ratings-disclosure')).toBeTruthy();
        expect(screen.getByText('setting.hotkey_playbackPlayPause')).toBeTruthy();
        expect(screen.getByText('setting.hotkey_globalSearch')).toBeTruthy();
        expect(screen.getAllByText('setting.hotkeyColumns.global').length).toBeGreaterThan(0);
    });

    it('enters recording mode on click, records key combo, and clears hotkey', () => {
        render(<HotkeyManagerSettings />);

        const btn = screen.getByTestId('hotkey-btn-playPause');
        fireEvent.click(btn);
        expect(screen.getByText('setting.hotkeyPressKeys')).toBeTruthy();

        fireEvent.keyDown(btn, { code: 'KeyP', ctrlKey: true });
        expect(state.setSettings).toHaveBeenCalledWith({
            hotkeys: {
                bindings: expect.objectContaining({
                    playPause: { allowGlobal: true, hotkey: 'mod+p', isGlobal: false },
                }),
            },
        });

        state.setSettings.mockReset();
        fireEvent.click(screen.getByTestId('hotkey-clear-globalSearch'));
        expect(state.setSettings).toHaveBeenCalledWith({
            hotkeys: {
                bindings: expect.objectContaining({
                    globalSearch: { allowGlobal: false, hotkey: '', isGlobal: false },
                }),
            },
        });
    });

    it('filters groups by search keyword', () => {
        useSettingSearchStore.setState({ search: 'globalsearch' });
        render(<HotkeyManagerSettings />);

        expect(screen.queryByText('setting.hotkeyGroups.playback')).toBeNull();
        expect(screen.getByText('setting.hotkeyGroups.navigation')).toBeTruthy();
    });
});

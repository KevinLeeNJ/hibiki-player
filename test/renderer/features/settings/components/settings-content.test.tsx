// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';

const state = vi.hoisted(() => ({
    setSettings: vi.fn(),
    tab: 'region',
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('/@/renderer/platform/runtime', () => ({ isDesktop: () => true }));
vi.mock('/@/renderer/store/settings.store', () => ({
    useSettingsStore: (selector: (s: { tab: string }) => unknown) => selector({ tab: state.tab }),
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));
vi.mock('/@/renderer/features/shared/components/library-container', () => ({
    LibraryContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/icon/icon', () => ({ Icon: () => null }));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/renderer/features/settings/components/general/region-preset-settings', () => ({
    RegionPresetSettings: () => <div data-testid="cat-region">Region</div>,
}));
vi.mock('/@/renderer/features/settings/components/general/theme-settings', () => ({
    ThemeSettings: () => <div data-testid="cat-appearance">Appearance</div>,
}));
vi.mock('/@/renderer/features/settings/components/general/application-settings', () => ({
    ApplicationSettings: () => null,
}));
vi.mock('/@/renderer/features/settings/components/general/page-layout-settings', () => ({
    PageLayoutSettings: () => <div data-testid="cat-page-layout">Page Layout</div>,
}));
vi.mock('/@/renderer/features/settings/components/general/control-settings', () => ({
    ControlSettings: () => null,
}));
vi.mock('/@/renderer/features/settings/components/general/sidebar-settings', () => ({
    SidebarSettings: () => null,
}));
vi.mock('/@/renderer/features/settings/components/playback/playback-tab', () => ({
    PlaybackTab: () => <div data-testid="cat-playback">Playback</div>,
}));
vi.mock('/@/renderer/features/settings/components/general/lyric-settings', () => ({
    LyricSettings: () => <div data-testid="cat-lyrics">Lyrics</div>,
}));
vi.mock('/@/renderer/features/settings/components/general/online-search-settings', () => ({
    OnlineSearchSettings: () => <div data-testid="cat-online">Online</div>,
}));
vi.mock('/@/renderer/features/settings/components/general/streaming-accounts-settings', () => ({
    StreamingAccountsSettings: () => null,
}));
vi.mock('/@/renderer/features/settings/components/general/external-links-settings', () => ({
    ExternalLinksSettings: () => null,
}));
vi.mock('/@/renderer/features/settings/components/general/scrobble-settings', () => ({
    ScrobbleSettings: () => null,
}));
vi.mock('/@/renderer/features/settings/components/hotkeys/hotkeys-tab', () => ({
    HotkeysTab: () => <div data-testid="cat-hotkeys">Hotkeys</div>,
}));
vi.mock('/@/renderer/features/settings/components/window/window-tab', () => ({
    WindowTab: () => <div data-testid="cat-window">Window</div>,
}));
vi.mock('/@/renderer/features/settings/components/advanced/advanced-tab', () => ({
    AdvancedTab: () => <div data-testid="cat-advanced">Advanced</div>,
}));

import { SettingsContent } from '/@/renderer/features/settings/components/settings-content';

describe('SettingsContent', () => {
    beforeEach(() => {
        useSettingSearchStore.setState({ search: '' });
        state.tab = 'region';
        state.setSettings.mockReset();
    });

    afterEach(cleanup);

    it('renders sidebar navigation and switches categories on click', () => {
        render(<SettingsContent />);

        expect(screen.getByTestId('cat-region')).toBeTruthy();
        expect(screen.queryByTestId('cat-lyrics')).toBeNull();

        fireEvent.click(screen.getByText('page.setting.category.lyrics'));
        expect(state.setSettings).toHaveBeenCalledWith({ tab: 'lyrics' });
    });

    it('renders all categories for cross-category global search', () => {
        useSettingSearchStore.setState({ search: 'lyric' });
        render(<SettingsContent />);

        expect(screen.getByTestId('cat-region')).toBeTruthy();
        expect(screen.getByTestId('cat-lyrics')).toBeTruthy();
        expect(screen.getByTestId('cat-online')).toBeTruthy();
        expect(screen.getByTestId('cat-playback')).toBeTruthy();
    });

    it('maps legacy general tab to appearance', () => {
        state.tab = 'general';
        render(<SettingsContent />);
        expect(screen.getByTestId('cat-appearance')).toBeTruthy();
    });
});

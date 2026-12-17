// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    settings: {
        combinedLyricsAndVisualizer: false,
        showLyricsInSidebar: false,
        showQueueInSidebar: true,
        showVisualizerInSidebar: false,
        sidebarCollapsedNavigation: true,
        sidebarImageEnabled: true,
        sidebarPlaylistList: true,
        sidebarPlaylistMode: 'expanded',
        sidebarPlaylistSorting: false,
    },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked', () => ({
    useVisualizerExclusiveBlocked: () => false,
}));
vi.mock('/@/renderer/features/settings/components/general/sidebar-reorder', () => ({
    SidebarReorder: () => null,
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options.filter((o) => !o.isHidden).map((o) => <div key={o.title}>{o.title}</div>),
}));
vi.mock('/@/renderer/store', () => ({
    useGeneralSettings: () => state.settings,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));

import { SidebarSettings } from '/@/renderer/features/settings/components/general/sidebar-settings';

describe('SidebarSettings', () => {
    beforeEach(() => {
        state.settings = {
            combinedLyricsAndVisualizer: false,
            showLyricsInSidebar: false,
            showQueueInSidebar: true,
            showVisualizerInSidebar: false,
            sidebarCollapsedNavigation: true,
            sidebarImageEnabled: true,
            sidebarPlaylistList: true,
            sidebarPlaylistMode: 'expanded',
            sidebarPlaylistSorting: false,
        };
    });

    afterEach(cleanup);

    it('removes dead playlist folder and regex controls and shows sidebar image toggle', () => {
        render(<SidebarSettings />);

        expect(screen.getByText('setting.sidebarImageEnabled')).toBeTruthy();
        expect(screen.queryByText('setting.sidebarPlaylistListFilterRegex')).toBeNull();
        expect(screen.queryByText('setting.sidebarPlaylistFolders')).toBeNull();
        expect(screen.queryByText('setting.sidebarPlaylistFolderSeparator')).toBeNull();
        expect(screen.queryByText('setting.sidebarPlaylistFolderView')).toBeNull();
        expect(screen.queryByText('setting.sidebarPlaylistFolderTreeIndent')).toBeNull();
        expect(screen.queryByText('setting.sidebarPlaylistFolderTreeLineColor')).toBeNull();
    });

    it('hides playlist sorting and mode when playlist list is disabled', () => {
        state.settings.sidebarPlaylistList = false;
        render(<SidebarSettings />);

        expect(screen.getByText('setting.sidebarPlaylistList')).toBeTruthy();
        expect(screen.queryByText('setting.sidebarPlaylistSorting')).toBeNull();
        expect(screen.queryByText('setting.sidebarPlaylistMode')).toBeNull();
    });

    it('shows playlist sorting and mode when playlist list is enabled', () => {
        render(<SidebarSettings />);

        expect(screen.getByText('setting.sidebarPlaylistSorting')).toBeTruthy();
        expect(screen.getByText('setting.sidebarPlaylistMode')).toBeTruthy();
    });

    it('hides combined lyrics/visualizer when neither sidebar surface is enabled', () => {
        render(<SidebarSettings />);
        expect(screen.queryByText('setting.combinedLyricsAndVisualizer')).toBeNull();

        cleanup();
        state.settings.showLyricsInSidebar = true;
        render(<SidebarSettings />);
        expect(screen.getByText('setting.combinedLyricsAndVisualizer')).toBeTruthy();
    });
});

// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    settings: {
        albumStrategy: 'similar',
        allowDuplicates: false,
        enabled: false,
        itemCount: 10,
        mode: 'songs',
        onlySimilar: false,
        songStrategy: 'similar',
        timing: 3,
    },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options.filter((o) => !o.isHidden).map((o) => <div key={o.title}>{o.title}</div>),
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    AUTO_DJ_MODE: { ALBUMS: 'albums', SONGS: 'songs' },
    AUTO_DJ_STRATEGY: { LIBRARY_RANDOM: 'library_random', SIMILAR: 'similar' },
    useAutoDJSettings: () => state.settings,
    useLocalRecommendationSettings: () => ({ enabled: false }),
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));

import { AutoDJSettings } from '/@/renderer/features/settings/components/playback/auto-dj-settings';

describe('AutoDJSettings', () => {
    beforeEach(() => {
        state.settings = {
            albumStrategy: 'similar',
            allowDuplicates: false,
            enabled: false,
            itemCount: 10,
            mode: 'songs',
            onlySimilar: false,
            songStrategy: 'similar',
            timing: 3,
        };
    });

    afterEach(cleanup);

    it('hides all sub-options when auto DJ is disabled', () => {
        render(<AutoDJSettings />);

        expect(screen.getByText('setting.autoDJ_enabled')).toBeTruthy();
        expect(screen.queryByText('setting.autoDJ_mode')).toBeNull();
        expect(screen.queryByText('setting.autoDJ_songStrategy')).toBeNull();
        expect(screen.queryByText('setting.autoDJ_albumStrategy')).toBeNull();
        expect(screen.queryByText('setting.autoDJ_itemCount')).toBeNull();
        expect(screen.queryByText('setting.autoDJ_timing')).toBeNull();
        expect(screen.queryByText('setting.autoDJ_allowDuplicates')).toBeNull();
        expect(screen.queryByText('setting.autoDJ_onlySimilar')).toBeNull();
    });

    it('shows song strategy only in songs mode', () => {
        state.settings.enabled = true;
        state.settings.mode = 'songs';
        render(<AutoDJSettings />);

        expect(screen.getByText('setting.autoDJ_mode')).toBeTruthy();
        expect(screen.getByText('setting.autoDJ_songStrategy')).toBeTruthy();
        expect(screen.getByText('setting.autoDJ_itemCount')).toBeTruthy();
        expect(screen.queryByText('setting.autoDJ_albumStrategy')).toBeNull();
    });

    it('shows album strategy only in albums mode', () => {
        state.settings.enabled = true;
        state.settings.mode = 'albums';
        render(<AutoDJSettings />);

        expect(screen.getByText('setting.autoDJ_albumStrategy')).toBeTruthy();
        expect(screen.queryByText('setting.autoDJ_songStrategy')).toBeNull();
    });
});

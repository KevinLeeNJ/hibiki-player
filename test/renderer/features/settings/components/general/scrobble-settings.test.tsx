// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    currentServer: { id: 'srv-1', type: 'navidrome' } as undefined | { id: string; type: string },
    playbackSettings: {
        scrobble: {
            enabled: false,
            minimumMode: 'both',
            notify: false,
            scrobbleAtDuration: 240,
            scrobbleAtPercentage: 75,
        },
    },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options.filter((o) => !o.isHidden).map((o) => <div key={o.title}>{o.title}</div>),
}));
vi.mock('/@/renderer/store', () => ({
    useAppStore: () => false,
    useAppStoreActions: () => ({ setPrivateMode: vi.fn() }),
    useCurrentServer: () => state.currentServer,
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    ScrobbleMinimumMode: { BOTH: 'both', PERCENTAGE: 'percentage', SECONDS: 'seconds' },
    usePlaybackSettings: () => state.playbackSettings,
    useSettingsStore: () => state.playbackSettings.scrobble.minimumMode,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/slider/slider', () => ({ Slider: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));

import { ScrobbleSettings } from '/@/renderer/features/settings/components/general/scrobble-settings';

describe('ScrobbleSettings', () => {
    beforeEach(() => {
        state.currentServer = { id: 'srv-1', type: 'navidrome' };
        state.playbackSettings.scrobble.enabled = false;
    });

    afterEach(cleanup);

    it('hides scrobble settings completely on local libraries', () => {
        state.currentServer = { id: 'local-1', type: 'local' };
        const { container } = render(<ScrobbleSettings />);
        expect(container.textContent).toBe('');
    });

    it('hides scrobble threshold options when scrobbling is disabled', () => {
        render(<ScrobbleSettings />);

        expect(screen.getByText('setting.scrobble')).toBeTruthy();
        expect(screen.queryByText('setting.scrobbleMinimumMode')).toBeNull();
        expect(screen.queryByText('setting.minimumScrobblePercentage')).toBeNull();
        expect(screen.queryByText('setting.minimumScrobbleSeconds')).toBeNull();
        expect(screen.queryByText('setting.notify')).toBeNull();
    });

    it('shows scrobble threshold options when scrobbling is enabled', () => {
        state.playbackSettings.scrobble.enabled = true;

        render(<ScrobbleSettings />);

        expect(screen.getByText('setting.scrobbleMinimumMode')).toBeTruthy();
        expect(screen.getByText('setting.minimumScrobblePercentage')).toBeTruthy();
        expect(screen.getByText('setting.minimumScrobbleSeconds')).toBeTruthy();
        expect(screen.queryByText('setting.notify')).toBeNull();
    });
});

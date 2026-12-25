// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    settings: {
        replayGainClip: false,
        replayGainFallbackDB: undefined as number | undefined,
        replayGainMode: 'no',
        replayGainPreampDB: 0,
    },
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: { context?: string }) =>
            options?.context ? `${key}_${options.context}` : key,
    }),
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options, title }: { options: SettingOption[]; title?: string }) => (
        <div>
            {title && <h3>{title}</h3>}
            {options
                .filter((o) => !o.isHidden)
                .map((o) => (
                    <div key={o.title}>{o.title}</div>
                ))}
        </div>
    ),
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useMpvSettings: () => state.settings,
    usePlaybackType: () => 'local',
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));

import { ReplayGainSettings } from '/@/renderer/features/settings/components/playback/replay-gain-settings';

describe('ReplayGainSettings', () => {
    beforeEach(() => {
        state.settings = {
            replayGainClip: false,
            replayGainFallbackDB: undefined,
            replayGainMode: 'no',
            replayGainPreampDB: 0,
        };
    });

    afterEach(cleanup);

    it('has a section title and hides dependent options when mode is off', () => {
        render(<ReplayGainSettings />);

        expect(screen.getByText('page.setting.replayGain')).toBeTruthy();
        expect(screen.getByText('setting.replayGainMode')).toBeTruthy();
        expect(screen.queryByText('setting.replayGainPreamp')).toBeNull();
        expect(screen.queryByText('setting.replayGainClipping')).toBeNull();
        expect(screen.queryByText('setting.replayGainFallback')).toBeNull();
    });

    it('shows dependent options when ReplayGain is enabled', () => {
        state.settings.replayGainMode = 'track';
        render(<ReplayGainSettings />);

        expect(screen.getByText('setting.replayGainPreamp')).toBeTruthy();
        expect(screen.getByText('setting.replayGainClipping')).toBeTruthy();
        expect(screen.getByText('setting.replayGainFallback')).toBeTruthy();
    });
});

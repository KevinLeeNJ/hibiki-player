// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    playbackType: 'local',
    setSettings: vi.fn(),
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
                    <div key={o.title}>
                        <span>{o.title}</span>
                        <span>{o.description}</span>
                        {o.control}
                    </div>
                ))}
        </div>
    ),
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useMpvSettings: () => state.settings,
    usePlaybackType: () => state.playbackType,
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));

import { ReplayGainSettings } from '/@/renderer/features/settings/components/playback/replay-gain-settings';

describe('ReplayGainSettings', () => {
    beforeEach(() => {
        vi.stubGlobal('matchMedia', () => ({
            addEventListener: vi.fn(),
            matches: false,
            removeEventListener: vi.fn(),
        }));
        vi.stubGlobal(
            'ResizeObserver',
            class {
                disconnect = vi.fn();
                observe = vi.fn();
                unobserve = vi.fn();
            },
        );
        state.playbackType = 'local';
        state.settings = {
            replayGainClip: false,
            replayGainFallbackDB: undefined,
            replayGainMode: 'no',
            replayGainPreampDB: 0,
        };
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('has a section title and hides dependent options when mode is off', () => {
        render(<ReplayGainSettings />, { wrapper: MantineProvider });

        expect(screen.getByText('page.setting.replayGain')).toBeTruthy();
        expect(screen.getByText('setting.replayGainMode')).toBeTruthy();
        expect(screen.queryByText('setting.replayGainPreamp')).toBeNull();
        expect(screen.queryByText('setting.replayGainClipping')).toBeNull();
        expect(screen.queryByText('setting.replayGainFallback')).toBeNull();
    });

    it('offers all four modes in order and saves auto', () => {
        render(<ReplayGainSettings />, { wrapper: MantineProvider });
        expect(screen.getAllByRole('radio').map((input) => input.getAttribute('value'))).toEqual([
            'no',
            'auto',
            'track',
            'album',
        ]);
        fireEvent.click(screen.getByLabelText('setting.replayGainMode_optionAuto'));
        expect(state.setSettings).toHaveBeenCalledWith({
            playback: { mpvProperties: { replayGainMode: 'auto' } },
        });
    });

    it('disables every mode during DLNA playback', () => {
        state.playbackType = 'dlna';
        render(<ReplayGainSettings />, { wrapper: MantineProvider });
        for (const input of screen.getAllByRole('radio')) {
            expect(input.hasAttribute('disabled')).toBe(true);
        }
    });

    it.each(['auto', 'track', 'album'])('shows dependent options in %s mode', (mode) => {
        state.settings.replayGainMode = mode;
        render(<ReplayGainSettings />, { wrapper: MantineProvider });

        expect(screen.getByText(`setting.replayGainMode_${mode}`)).toBeTruthy();
        expect(screen.getByText('setting.replayGainPreamp')).toBeTruthy();
        expect(screen.getByText('setting.replayGainClipping')).toBeTruthy();
        expect(screen.getByText('setting.replayGainFallback')).toBeTruthy();
    });
});

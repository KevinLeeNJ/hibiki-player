// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    isElectron: true,
    settings: {
        artistRadioCount: 50,
        buttonSize: 20,
        followCurrentSong: false,
        playButtonBehavior: 0,
        playerbarSlider: { type: 'waveform' },
        skipButtons: { enabled: true, skipBackwardSeconds: 5, skipForwardSeconds: 5 },
        upNextQueue: true,
        volumeWheelStep: 5,
        volumeWidth: 100,
    },
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => state.isElectron,
    };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options
            .filter((o) => !o.isHidden)
            .map((o) => (
                <div key={o.title}>
                    <span>{o.title}</span>
                    {o.control}
                </div>
            )),
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    BarAlign: { BOTTOM: 'bottom', CENTER: 'center', TOP: 'top' },
    PlayerbarSliderType: { SLIDER: 'slider', WAVEFORM: 'waveform' },
    useGeneralSettings: () => state.settings,
    usePlayerbarSlider: () => state.settings.playerbarSlider,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/slider/slider', () => ({ Slider: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({
        'aria-label': ariaLabel,
        checked,
        onChange,
    }: {
        'aria-label'?: string;
        checked?: boolean;
        onChange?: (e: { currentTarget: { checked: boolean } }) => void;
    }) => (
        <input
            aria-label={ariaLabel}
            checked={checked}
            onChange={(e) => onChange?.({ currentTarget: { checked: e.currentTarget.checked } })}
            type="checkbox"
        />
    ),
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock('/@/shared/components/tooltip/tooltip', () => ({
    Tooltip: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { ControlSettings } from '/@/renderer/features/settings/components/general/control-settings';

describe('ControlSettings', () => {
    beforeEach(() => {
        state.isElectron = true;
    });

    afterEach(cleanup);

    it('removes dead microtonal controls and collapses fine-grained options by default', () => {
        render(<ControlSettings />);

        expect(screen.getByText('setting.playButtonBehavior')).toBeTruthy();
        expect(screen.getByText('setting.upNextQueue')).toBeTruthy();
        expect(screen.getByText('setting.followCurrentSong')).toBeTruthy();
        expect(screen.getByText('setting.showSkipButtons')).toBeTruthy();
        expect(screen.getByText('setting.volumeWheelStep')).toBeTruthy();
        expect(screen.getByText('setting.playerbarSlider')).toBeTruthy();
        expect(screen.getByText('setting.advancedControlOptions')).toBeTruthy();

        expect(screen.queryByText('setting.microtonalPitchControls')).toBeNull();
        expect(screen.queryByText('setting.buttonSize')).toBeNull();
        expect(screen.queryByText('setting.volumeWidth')).toBeNull();
        expect(screen.queryByText('setting.artistRadioCount')).toBeNull();
        expect(screen.queryByText('setting.playerbarWaveformBarWidth')).toBeNull();
    });

    it('shows fine-grained options when expanded but hides Electron no-op waveform controls', () => {
        render(<ControlSettings />);

        const toggle = screen.getByLabelText('setting.advancedControlOptions') as HTMLInputElement;
        fireEvent.click(toggle);

        expect(screen.getByText('setting.buttonSize')).toBeTruthy();
        expect(screen.getByText('setting.volumeWidth')).toBeTruthy();
        expect(screen.getByText('setting.artistRadioCount')).toBeTruthy();
        expect(screen.getByText('setting.playerbarWaveformBarWidth')).toBeTruthy();
        expect(screen.getByText('setting.playerbarWaveformGap')).toBeTruthy();
        expect(screen.getByText('setting.playerbarWaveformRadius')).toBeTruthy();
        expect(screen.getByText('setting.playerbarWaveformStretch')).toBeTruthy();
        expect(screen.queryByText('setting.playerbarWaveformAlign')).toBeNull();
        expect(screen.queryByText('setting.waveformLoadingDelay')).toBeNull();
    });
});

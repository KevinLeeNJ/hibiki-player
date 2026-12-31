import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { NativeOutputSettings } from '/@/renderer/features/settings/components/playback/native-output-settings';

const state = vi.hoisted(() => ({
    openExclusiveDeviceModal: vi.fn(),
    playback: {
        mpvProperties: { audioExclusiveMode: 'no' as 'no' | 'yes', audioSampleRateHz: 0 },
        nativeAudioDeviceId: 'default',
    },
    setSettings: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: { context?: string }) =>
            options?.context ? `${key}_${options.context}` : key,
    }),
}));
vi.mock('/@/renderer/features/settings/components/playback/exclusive-device-modal', () => ({
    openExclusiveDeviceModal: state.openExclusiveDeviceModal,
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) => (
        <div>
            {options.map((option) => (
                <div key={String(option.title)}>
                    <span>{option.description}</span>
                    {option.control}
                </div>
            ))}
        </div>
    ),
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useSettingsStore: Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
        getState: () => state,
    }),
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({
    NumberInput: () => null,
}));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({
        checked,
        disabled,
        onChange,
    }: {
        checked: boolean;
        disabled: boolean;
        onChange: (event: { currentTarget: { checked: boolean } }) => void;
    }) => (
        <input
            aria-label="exclusive-switch"
            checked={checked}
            disabled={disabled}
            onChange={(event) =>
                onChange({ currentTarget: { checked: event.currentTarget.checked } })
            }
            type="checkbox"
        />
    ),
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: React.PropsWithChildren) => <span>{children}</span>,
}));

afterEach(() => {
    cleanup();
    state.openExclusiveDeviceModal.mockReset();
    state.setSettings.mockReset();
    state.playback.mpvProperties.audioExclusiveMode = 'no';
    state.playback.nativeAudioDeviceId = 'default';
    vi.unstubAllGlobals();
});

it('prompts to select an explicit device when enabling exclusive mode on macOS default output', () => {
    vi.stubGlobal('api', { utils: { isMacOS: () => true, isWindows: () => false } });
    render(<NativeOutputSettings />);

    expect(screen.getByText('setting.audioExclusiveMode_description')).toBeTruthy();
    const toggle = screen.getByLabelText<HTMLInputElement>('exclusive-switch');
    expect(toggle.disabled).toBe(false);
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    expect(state.openExclusiveDeviceModal).toHaveBeenCalledWith('setting.audioExclusiveMode');
    expect(state.setSettings).not.toHaveBeenCalled();
});

it('enables exclusive mode directly when an explicit macOS device is selected', () => {
    vi.stubGlobal('api', { utils: { isMacOS: () => true, isWindows: () => false } });
    state.playback.nativeAudioDeviceId = 'USB_DAC_UID';
    render(<NativeOutputSettings />);

    const toggle = screen.getByLabelText<HTMLInputElement>('exclusive-switch');
    fireEvent.click(toggle);
    expect(state.openExclusiveDeviceModal).not.toHaveBeenCalled();
    expect(state.setSettings).toHaveBeenCalledWith({
        playback: { mpvProperties: { audioExclusiveMode: 'yes' } },
    });
});

import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
    AudioSettings,
    selectAudioDestination,
} from '/@/renderer/features/settings/components/playback/audio-settings';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const platform = vi.hoisted(() => ({ desktop: false }));
const mocks = vi.hoisted(() => ({
    openSwitchToDefaultConfirmModal: vi.fn(),
    playback: {
        mpvProperties: { audioExclusiveMode: 'no' as 'no' | 'yes' },
        nativeAudioDeviceId: 'default',
        type: 'local',
        webAudio: false,
    },
    setSettings: vi.fn(),
}));
vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => platform.desktop,
    };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/playback/exclusive-device-modal', () => ({
    openSwitchToDefaultConfirmModal: mocks.openSwitchToDefaultConfirmModal,
}));
vi.mock('/@/renderer/features/settings/components/playback/native-output-settings', () => ({
    NativeOutputSettings: () => null,
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options
            .filter(({ isHidden }) => !isHidden)
            .map(({ title }) => <div key={title}>{title}</div>),
}));
vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => undefined,
    usePlayerStatus: () => PlayerStatus.PAUSED,
    useSettingsStore: {
        getState: () => ({
            actions: { setSettings: mocks.setSettings },
            playback: mocks.playback,
        }),
    },
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    usePlaybackSettings: () => ({ type: PlayerType.LOCAL, webAudio: false }),
    usePlaybackType: () => PlayerType.LOCAL,
    useSettingsStoreActions: () => ({ setSettings: mocks.setSettings }),
}));
vi.mock('/@/shared/api/utils', () => ({ hasFeature: () => false }));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
    cleanup();
    mocks.openSwitchToDefaultConfirmModal.mockReset();
    mocks.setSettings.mockReset();
    mocks.playback.mpvProperties.audioExclusiveMode = 'no';
    mocks.playback.nativeAudioDeviceId = 'default';
    vi.unstubAllGlobals();
});

it('omits browser-only audio player and Web Audio toggles', () => {
    platform.desktop = true;
    vi.stubGlobal('api', {
        hostBridge: { backend: { listOutputDevices: () => new Promise(() => {}) } },
    });
    render(<AudioSettings />);
    expect(screen.queryByText('setting.audioPlayer')).toBeNull();
    expect(screen.queryByText('setting.webAudio')).toBeNull();
    expect(screen.getByText('setting.audioDevice')).toBeTruthy();
});

it('requires confirmation before switching from exclusive macOS device to default', () => {
    vi.stubGlobal('api', {
        utils: { isMacOS: () => true, isWindows: () => false },
    });
    mocks.playback.nativeAudioDeviceId = 'USB_DAC_UID';
    mocks.playback.mpvProperties.audioExclusiveMode = 'yes';

    selectAudioDestination('default');
    expect(mocks.openSwitchToDefaultConfirmModal).toHaveBeenCalledTimes(1);
    expect(mocks.setSettings).not.toHaveBeenCalled();

    const [, onConfirm] = mocks.openSwitchToDefaultConfirmModal.mock.calls[0] as [
        string,
        () => void,
    ];
    onConfirm();
    expect(mocks.setSettings).toHaveBeenCalledWith({
        playback: {
            mpvProperties: { audioExclusiveMode: 'no' },
            nativeAudioDeviceId: 'default',
            type: PlayerType.LOCAL,
        },
    });
});

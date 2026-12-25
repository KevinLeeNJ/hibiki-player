import { t } from 'i18next';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openSwitchToDefaultConfirmModal } from './exclusive-device-modal';
import { NativeOutputSettings } from './native-output-settings';

import { isExclusiveOutputAvailableForDevice } from '/@/renderer/features/player/audio-player/native-output-support';
import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useSettingsStore } from '/@/renderer/store';
import {
    usePlaybackSettings,
    usePlaybackType,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { logger } from '/@/renderer/utils/logger';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { toast } from '/@/shared/components/toast/toast';
import { PlayerType } from '/@/shared/types/types';

const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;

export type AudioDeviceOption = { label: string; value: string };

export const getDefaultAudioDevice = (devices: AudioDeviceOption[]): null | string => {
    return devices.find((device) => device.value === 'default')?.value ?? devices[0]?.value ?? null;
};

export function selectAudioDestination(value: null | string): void {
    const nextDeviceId = value ?? 'default';
    const { playback } = useSettingsStore.getState();
    const currentlyExclusive =
        isExclusiveOutputAvailableForDevice(playback.nativeAudioDeviceId) &&
        playback.mpvProperties.audioExclusiveMode === 'yes';
    const willDisableExclusive = !isExclusiveOutputAvailableForDevice(nextDeviceId);

    if (currentlyExclusive && willDisableExclusive) {
        openSwitchToDefaultConfirmModal(t('setting.audioDevice'), () => {
            applyAudioDestination(value);
        });
        return;
    }

    applyAudioDestination(value);
}

function applyAudioDestination(value: null | string): void {
    const nextDeviceId = value ?? 'default';
    const currentType = useSettingsStore.getState().playback.type;
    if (currentType === PlayerType.DLNA) {
        void getDesktopBridge()
            ?.dlnaPlayer?.disconnect()
            .catch(() => {});
    }
    const disableExclusive = !isExclusiveOutputAvailableForDevice(nextDeviceId);
    useSettingsStore.getState().actions.setSettings({
        playback: {
            ...(disableExclusive ? { mpvProperties: { audioExclusiveMode: 'no' } } : {}),
            nativeAudioDeviceId: nextDeviceId,
            type: PlayerType.LOCAL,
        },
    });
    ipc?.send('settings-set', {
        property: 'playbackType',
        value: PlayerType.LOCAL,
    });
}

export const useAudioDevices = (playbackType: PlayerType) => {
    const [audioDevices, setAudioDevices] = useState<AudioDeviceOption[]>([]);
    useEffect(() => {
        const bridge = getDesktopBridge();
        if (!bridge) {
            return;
        }
        let cancelled = false;
        const refresh = async () => {
            try {
                const { devices } = await bridge.hostBridge.backend.listOutputDevices();
                const options = [
                    { label: t('common.default'), value: 'default' },
                    ...devices.map((device) => ({ label: device.name, value: device.id })),
                ];
                if (!cancelled) {
                    setAudioDevices(options);
                }
            } catch (error) {
                logger.error('Failed to enumerate native audio devices', { error });
                if (!cancelled) {
                    toast.error({ message: t('error.audioDeviceFetchError') });
                }
            }
        };
        void refresh();
        navigator.mediaDevices?.addEventListener('devicechange', refresh);
        return () => {
            cancelled = true;
            navigator.mediaDevices?.removeEventListener('devicechange', refresh);
        };
    }, [playbackType]);
    return audioDevices;
};

export const AudioSettings = memo(() => {
    const { t } = useTranslation();
    const settings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const playbackType = usePlaybackType();

    const audioDevices = useAudioDevices(playbackType);
    const audioDeviceId = settings.nativeAudioDeviceId;
    const isCasting = settings.type === PlayerType.DLNA;

    const audioOptions: SettingOption[] = [
        {
            control: (
                <Select
                    clearable
                    data={audioDevices}
                    onChange={selectAudioDestination}
                    value={audioDeviceId ?? getDefaultAudioDevice(audioDevices)}
                />
            ),
            description: t('setting.audioDevice', { context: 'description' }),
            title: t('setting.audioDevice'),
        },
        {
            control: (
                <Switch
                    checked={settings.preservePitch}
                    onChange={(e) => {
                        setSettings({
                            playback: { preservePitch: e.currentTarget.checked },
                        });
                    }}
                />
            ),
            description: t('setting.preservePitch', { context: 'description' }),
            title: t('setting.preservePitch'),
        },
        {
            control: (
                <Switch
                    checked={settings.audioFadeOnStatusChange}
                    disabled={isCasting}
                    onChange={(e) => {
                        setSettings({
                            playback: { audioFadeOnStatusChange: e.currentTarget.checked },
                        });
                    }}
                />
            ),
            description: isCasting
                ? t('linkage.dlnaFadeUnavailable')
                : t('setting.audioFadeOnStatusChange', { context: 'description' }),
            title: t('setting.audioFadeOnStatusChange'),
        },
    ];

    return (
        <>
            <SettingsSection
                extra={
                    isCasting ? (
                        <LinkageNotice
                            actionLabel={t('linkage.stopDlnaCast')}
                            message={t('linkage.dlnaFadeUnavailable')}
                            onAction={() => void stopDlnaCast()}
                        />
                    ) : undefined
                }
                options={audioOptions}
                sectionId="playback-audio"
                title={t('page.setting.audio')}
            />
            {!isCasting && <NativeOutputSettings />}
        </>
    );
});

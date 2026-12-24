import { t } from 'i18next';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openSwitchToDefaultConfirmModal } from './exclusive-device-modal';
import { NativeOutputSettings } from './native-output-settings';

import { isExclusiveOutputAvailableForDevice } from '/@/renderer/features/player/audio-player/native-output-support';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useCurrentServer, useSettingsStore } from '/@/renderer/store';
import {
    usePlaybackSettings,
    usePlaybackType,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { logger } from '/@/renderer/utils/logger';
import { hasFeature } from '/@/shared/api/utils';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { toast } from '/@/shared/components/toast/toast';
import { ServerFeature } from '/@/shared/types/features-types';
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
    const willDisableExclusive =
        value !== PlayerType.JUKEBOX && !isExclusiveOutputAvailableForDevice(nextDeviceId);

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
    const disableExclusive =
        value !== PlayerType.JUKEBOX && !isExclusiveOutputAvailableForDevice(nextDeviceId);
    useSettingsStore.getState().actions.setSettings({
        playback:
            value === PlayerType.JUKEBOX
                ? { type: PlayerType.JUKEBOX }
                : {
                      ...(disableExclusive ? { mpvProperties: { audioExclusiveMode: 'no' } } : {}),
                      nativeAudioDeviceId: nextDeviceId,
                      type: PlayerType.WEB,
                  },
    });
    ipc?.send('settings-set', {
        property: 'playbackType',
        value: value === PlayerType.JUKEBOX ? PlayerType.JUKEBOX : PlayerType.WEB,
    });
}

export const useAudioDevices = (playbackType: PlayerType) => {
    const [audioDevices, setAudioDevices] = useState<AudioDeviceOption[]>([]);
    const server = useCurrentServer();
    useEffect(() => {
        if (!isDesktop()) {
            return;
        }
        let cancelled = false;
        const refresh = async () => {
            try {
                const { devices } =
                    await getDesktopBridge()!.hostBridge.backend.listOutputDevices();
                const options = [
                    { label: t('common.default'), value: 'default' },
                    ...devices.map((device) => ({ label: device.name, value: device.id })),
                    ...(hasFeature(server, ServerFeature.JUKEBOX)
                        ? [{ label: 'Jukebox', value: PlayerType.JUKEBOX }]
                        : []),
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
    }, [playbackType, server]);
    return audioDevices;
};

export const AudioSettings = memo(() => {
    const { t } = useTranslation();
    const settings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const playbackType = usePlaybackType();

    const audioDevices = useAudioDevices(playbackType);
    const audioDeviceId =
        playbackType === PlayerType.JUKEBOX ? PlayerType.JUKEBOX : settings.nativeAudioDeviceId;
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
            isHidden: settings.type === PlayerType.DLNA || settings.type === PlayerType.JUKEBOX,
            title: t('setting.preservePitch'),
        },
        {
            control: (
                <Switch
                    checked={settings.audioFadeOnStatusChange}
                    onChange={(e) => {
                        setSettings({
                            playback: { audioFadeOnStatusChange: e.currentTarget.checked },
                        });
                    }}
                />
            ),
            description: t('setting.audioFadeOnStatusChange', { context: 'description' }),
            title: t('setting.audioFadeOnStatusChange'),
        },
    ];

    return (
        <>
            <SettingsSection options={audioOptions} title={t('page.setting.audio')} />
            {!isCasting && playbackType !== PlayerType.JUKEBOX && <NativeOutputSettings />}
        </>
    );
});

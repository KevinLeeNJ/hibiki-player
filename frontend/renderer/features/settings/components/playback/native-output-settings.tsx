import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openExclusiveDeviceModal } from './exclusive-device-modal';

import {
    isExclusiveOutputAvailableForDevice,
    isExclusiveOutputEnabled,
    isExclusiveOutputSupported,
} from '/@/renderer/features/player/audio-player/native-output-support';
import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { useSettingsStore, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';

export function NativeOutputSettings() {
    const { t } = useTranslation();
    const exclusiveSupported = isExclusiveOutputSupported();
    return (
        <SettingsSection
            options={[
                {
                    control: <SampleRateControl />,
                    description: t('setting.sampleRate', { context: 'description' }),
                    title: t('setting.sampleRate'),
                },
                {
                    control: <ExclusiveControl supported={exclusiveSupported} />,
                    description: exclusiveSupported
                        ? t('setting.audioExclusiveMode', { context: 'description' })
                        : t('setting.audioExclusiveModeUnsupported'),
                    title: t('setting.audioExclusiveMode'),
                },
            ]}
            title={t('page.setting.nativeOutput')}
        />
    );
}

function ExclusiveControl({ supported }: { supported: boolean }) {
    const { t } = useTranslation();
    const checked = useSettingsStore(({ playback }) => isExclusiveOutputEnabled(playback));
    const { setSettings } = useSettingsStoreActions();
    return (
        <Switch
            checked={checked}
            disabled={!supported}
            onChange={(event) => {
                const wantsExclusive = event.currentTarget.checked;
                const { nativeAudioDeviceId } = useSettingsStore.getState().playback;
                if (wantsExclusive && !isExclusiveOutputAvailableForDevice(nativeAudioDeviceId)) {
                    openExclusiveDeviceModal(t('setting.audioExclusiveMode'));
                    return;
                }
                setSettings({
                    playback: {
                        mpvProperties: {
                            audioExclusiveMode: wantsExclusive ? 'yes' : 'no',
                        },
                    },
                });
            }}
        />
    );
}

function SampleRateControl() {
    const sampleRate = useSettingsStore(({ playback }) => playback.mpvProperties.audioSampleRateHz);
    const { setSettings } = useSettingsStoreActions();
    const [rate, setRate] = useState<number | string>(sampleRate || '');
    const commitRate = () => {
        const value = Number(rate);
        const audioSampleRateHz = value >= 8000 ? Math.min(384000, Math.round(value)) : 0;
        setRate(audioSampleRateHz || '');
        setSettings({ playback: { mpvProperties: { audioSampleRateHz } } });
    };
    return (
        <NumberInput
            allowDecimal={false}
            max={384000}
            min={0}
            onBlur={commitRate}
            onChange={setRate}
            onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
            }}
            placeholder="0"
            rightSection={<Text size="xs">Hz</Text>}
            value={rate}
        />
    );
}

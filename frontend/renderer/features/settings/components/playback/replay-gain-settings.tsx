import { useTranslation } from 'react-i18next';

import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import {
    SettingsState,
    useMpvSettings,
    usePlaybackType,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { PlayerType } from '/@/shared/types/types';

export function ReplayGainSettings() {
    const { t } = useTranslation();
    const settings = useMpvSettings();
    const playbackType = usePlaybackType();
    const isCasting = playbackType === PlayerType.DLNA;
    const { setSettings } = useSettingsStoreActions();
    const update = (properties: Partial<SettingsState['playback']['mpvProperties']>) => {
        setSettings({ playback: { mpvProperties: properties } });
    };
    const isEnabled = settings.replayGainMode !== 'no';

    const replayGainOptions: SettingOption[] = [
        {
            control: (
                <Select
                    data={[
                        {
                            label: t('setting.replayGainMode', {
                                context: 'optionNone',
                            }),
                            value: 'no',
                        },
                        {
                            label: t('setting.replayGainMode', {
                                context: 'optionTrack',
                            }),
                            value: 'track',
                        },
                        {
                            label: t('setting.replayGainMode', {
                                context: 'optionAlbum',
                            }),
                            value: 'album',
                        },
                    ]}
                    defaultValue={settings.replayGainMode}
                    disabled={isCasting}
                    onChange={(e) =>
                        e && update({ replayGainMode: e as typeof settings.replayGainMode })
                    }
                />
            ),
            description: t('setting.replayGainMode', {
                context: 'description',
                ReplayGain: 'ReplayGain',
            }),
            title: t('setting.replayGainMode', { ReplayGain: 'ReplayGain' }),
        },
        {
            control: (
                <NumberInput
                    defaultValue={settings.replayGainPreampDB}
                    disabled={isCasting}
                    onChange={(e) => update({ replayGainPreampDB: Number(e) || 0 })}
                    width={75}
                />
            ),
            description: t('setting.replayGainPreamp', {
                context: 'description',
                ReplayGain: 'ReplayGain',
            }),
            isHidden: !isEnabled,
            title: t('setting.replayGainPreamp', { ReplayGain: 'ReplayGain' }),
        },
        {
            control: (
                <Switch
                    defaultChecked={settings.replayGainClip}
                    disabled={isCasting}
                    onChange={(e) => update({ replayGainClip: e.currentTarget.checked })}
                />
            ),
            description: t('setting.replayGainClipping', {
                context: 'description',
                ReplayGain: 'ReplayGain',
            }),
            isHidden: !isEnabled,
            title: t('setting.replayGainClipping', { ReplayGain: 'ReplayGain' }),
        },
        {
            control: (
                <NumberInput
                    defaultValue={settings.replayGainFallbackDB}
                    disabled={isCasting}
                    onBlur={(e) =>
                        update({
                            replayGainFallbackDB:
                                e.currentTarget.value === ''
                                    ? undefined
                                    : Number(e.currentTarget.value),
                        })
                    }
                    width={75}
                />
            ),
            description: t('setting.replayGainFallback', {
                context: 'description',
                ReplayGain: 'ReplayGain',
            }),
            isHidden: !isEnabled,
            title: t('setting.replayGainFallback', { ReplayGain: 'ReplayGain' }),
        },
    ];

    return (
        <SettingsSection
            extra={
                isCasting ? (
                    <LinkageNotice
                        actionLabel={t('linkage.stopDlnaCast')}
                        message={t('linkage.dlnaBypassedLocalDsp')}
                        onAction={() => void stopDlnaCast()}
                    />
                ) : undefined
            }
            options={replayGainOptions}
            sectionId="playback-replaygain"
            title={t('page.setting.replayGain')}
        />
    );
}

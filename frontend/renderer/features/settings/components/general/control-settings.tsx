import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { settingOptions } from '../setting-option';

import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { isDesktop } from '/@/renderer/platform/runtime';
import {
    BarAlign,
    PlayerbarSliderType,
    useGeneralSettings,
    usePlayerbarSlider,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { Play } from '/@/shared/types/types';

export const ControlSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const playerbarSlider = usePlayerbarSlider();
    const { setSettings } = useSettingsStoreActions();
    const [showAdvanced, setShowAdvanced] = useState(false);

    const option = settingOptions(t);
    const general = (patch: Partial<typeof settings>) =>
        setSettings({ general: { ...settings, ...patch } });
    const skip = (patch: Partial<typeof settings.skipButtons>) =>
        general({ skipButtons: { ...settings.skipButtons, ...patch } });
    const waveform = (patch: Partial<typeof playerbarSlider>) =>
        general({ playerbarSlider: { ...playerbarSlider, ...patch } });
    const advanced = { isHidden: !showAdvanced };
    const webAdvanced = { isHidden: !showAdvanced || isDesktop() };

    const skipDuration = (field: 'skipBackwardSeconds' | 'skipForwardSeconds', label: string) => (
        <Tooltip label={label}>
            <NumberInput
                defaultValue={settings.skipButtons[field]}
                min={0}
                onBlur={(event) => skip({ [field]: Number(event.currentTarget.value) })}
                width={75}
            />
        </Tooltip>
    );

    const bounded = (field: 'artistRadioCount' | 'buttonSize', min: number, max: number) =>
        option(
            'setting.' + field,
            <NumberInput
                defaultValue={settings[field]}
                hideControls={field === 'buttonSize' ? false : undefined}
                max={max}
                min={min}
                onBlur={(event) => {
                    if (!event) return;
                    const value = event.currentTarget.value;
                    general({
                        [field]: value
                            ? Math.min(Math.max(Number(value), min), max)
                            : settings[field],
                    });
                }}
                width={75}
            />,
            advanced,
        );

    const waveSlider = (
        key: string,
        field: 'barGap' | 'barRadius' | 'barWidth',
        initial: number,
        max: number,
    ) =>
        option(
            key,
            <Slider
                defaultValue={initial}
                max={max}
                min={0}
                onChangeEnd={(value) => waveform({ [field]: value })}
                step={1}
                styles={{ root: {} }}
                w="120px"
            />,
            advanced,
        );

    const controlOptions = [
        option(
            'setting.showSkipButtons',
            <Switch
                aria-label="Toggle skip buttons"
                defaultChecked={settings.skipButtons?.enabled}
                onChange={(event) => skip({ enabled: event.currentTarget.checked })}
            />,
        ),
        option(
            'setting.skipDuration',
            <Group>
                {skipDuration('skipBackwardSeconds', t('common.backward'))}
                {skipDuration('skipForwardSeconds', t('common.forward'))}
            </Group>,
        ),
        option(
            'setting.playButtonBehavior',
            <Select
                data={[
                    {
                        label: t('setting.playButtonBehavior', { context: 'optionPlay' }),
                        value: Play.NOW,
                    },
                    {
                        label: t('setting.playButtonBehavior', { context: 'optionAddNext' }),
                        value: Play.NEXT,
                    },
                    {
                        label: t('setting.playButtonBehavior', { context: 'optionAddLast' }),
                        value: Play.LAST,
                    },
                    {
                        label: t('setting.playButtonBehavior', { context: 'optionPlayShuffled' }),
                        value: Play.SHUFFLE,
                    },
                ]}
                defaultValue={settings.playButtonBehavior}
                onChange={(value) => general({ playButtonBehavior: value as Play })}
            />,
        ),
        option(
            'setting.upNextQueue',
            <Switch
                aria-label="Up Next queue"
                defaultChecked={settings.upNextQueue}
                onChange={(event) => general({ upNextQueue: event.currentTarget.checked })}
            />,
        ),
        option(
            'setting.followCurrentSong',
            <Switch
                aria-label="Follow current song"
                defaultChecked={settings.followCurrentSong}
                onChange={(event) => general({ followCurrentSong: event.currentTarget.checked })}
            />,
        ),
        option(
            'setting.volumeWheelStep',
            <Slider
                defaultValue={settings.volumeWheelStep}
                max={20}
                min={1}
                onChangeEnd={(volumeWheelStep) => general({ volumeWheelStep })}
                w={100}
            />,
        ),
        option(
            'setting.playerbarSlider',
            <SegmentedControl
                data={[
                    {
                        label: t('setting.playerbarSliderType', { context: 'optionSlider' }),
                        value: PlayerbarSliderType.SLIDER,
                    },
                    {
                        label: t('setting.playerbarSliderType', { context: 'optionWaveform' }),
                        value: PlayerbarSliderType.WAVEFORM,
                    },
                ]}
                onChange={(value) => waveform({ type: value as PlayerbarSliderType })}
                size="sm"
                value={playerbarSlider?.type || PlayerbarSliderType.WAVEFORM}
                w="100%"
            />,
        ),
        option(
            'setting.advancedControlOptions',
            <Switch
                aria-label={t('setting.advancedControlOptions')}
                checked={showAdvanced}
                onChange={(event) => setShowAdvanced(event.currentTarget.checked)}
            />,
        ),
        bounded('buttonSize', 15, 30),
        bounded('artistRadioCount', 10, 200),
        option(
            'setting.volumeWidth',
            <NumberInput
                defaultValue={settings.volumeWidth}
                max={180}
                min={30}
                onBlur={(event) => general({ volumeWidth: Number(event.currentTarget.value) })}
                placeholder="0"
                rightSection={<Text size="sm">px</Text>}
                width={75}
            />,
            advanced,
        ),
    ];

    if (playerbarSlider?.type === PlayerbarSliderType.WAVEFORM) {
        controlOptions.push(
            option(
                'setting.playerbarWaveformAlign',
                <SegmentedControl
                    data={[
                        {
                            label: t('setting.playerbarWaveformAlign', { context: 'optionTop' }),
                            value: BarAlign.TOP,
                        },
                        {
                            label: t('setting.playerbarWaveformAlign', { context: 'optionCenter' }),
                            value: BarAlign.CENTER,
                        },
                        {
                            label: t('setting.playerbarWaveformAlign', { context: 'optionBottom' }),
                            value: BarAlign.BOTTOM,
                        },
                    ]}
                    onChange={(value) =>
                        waveform({ barAlign: (value as BarAlign) || BarAlign.CENTER })
                    }
                    size="sm"
                    value={playerbarSlider.barAlign || BarAlign.CENTER}
                    w="100%"
                />,
                webAdvanced,
            ),
            waveSlider(
                'setting.playerbarWaveformBarWidth',
                'barWidth',
                playerbarSlider.barWidth ?? 2,
                10,
            ),
            waveSlider('setting.playerbarWaveformGap', 'barGap', playerbarSlider.barGap || 0, 10),
            waveSlider(
                'setting.playerbarWaveformRadius',
                'barRadius',
                playerbarSlider.barRadius ?? 4,
                20,
            ),
            option(
                'setting.playerbarWaveformStretch',
                <Switch
                    defaultChecked={playerbarSlider.stretched ?? false}
                    onChange={(event) => waveform({ stretched: event.currentTarget.checked })}
                />,
                advanced,
            ),
            option(
                'setting.waveformLoadingDelay',
                <NumberInput
                    defaultValue={playerbarSlider.loadingDelay ?? 2}
                    max={30}
                    min={0}
                    onBlur={(event) =>
                        waveform({
                            loadingDelay: event.currentTarget.value
                                ? Number(event.currentTarget.value)
                                : 2,
                        })
                    }
                    rightSection={<Text size="sm">s</Text>}
                    width={75}
                />,
                webAdvanced,
            ),
        );
    }
    return <SettingsSection options={controlOptions} title={t('page.setting.controls')} />;
});

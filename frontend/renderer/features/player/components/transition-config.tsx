import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { isExclusiveOutputAvailableForDevice } from '/@/renderer/features/player/audio-player/native-output-support';
import {
    nativeTransitionRateMismatch,
    subscribeNativeTransitionRateMismatch,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { useTransitionControlDisabled } from '/@/renderer/features/player/hooks/use-transition-control-disabled';
import { isDesktop } from '/@/renderer/platform/runtime';
import {
    usePlaybackSettings,
    usePlaybackType,
    usePlayerActions,
    usePlayerProperties,
} from '/@/renderer/store';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { CrossfadeStyle, PlayerStyle } from '/@/shared/types/types';

export const TransitionTypeConfig = () => {
    const { t } = useTranslation();
    const disabled = useTransitionControlDisabled('type');
    const { transitionType } = usePlayerProperties();
    const { setTransitionType } = usePlayerActions();
    const { mpvProperties, nativeAudioDeviceId } = usePlaybackSettings();
    const playbackType = usePlaybackType();
    const automaticExclusive =
        isDesktop() &&
        isExclusiveOutputAvailableForDevice(nativeAudioDeviceId) &&
        isClientPlayback(playbackType) &&
        mpvProperties.audioExclusiveMode === 'yes' &&
        !mpvProperties.audioSampleRateHz;
    const rateMismatch = useTransitionRateMismatch();

    if (!automaticExclusive) {
        return (
            <TransitionStyleControl
                disabled={disabled}
                onChange={setTransitionType}
                rateMismatch={rateMismatch}
                transitionType={transitionType}
            />
        );
    }

    return (
        <Stack
            gap="xs"
            style={{ maxWidth: '100%', width: 'var(--lg-settings-control-width, 100%)' }}
        >
            <TransitionStyleControl
                disabled={disabled}
                onChange={setTransitionType}
                rateMismatch={rateMismatch}
                transitionType={transitionType}
            />
            <Text c="dimmed" size="xs">
                {t(
                    rateMismatch
                        ? 'setting.playbackStyleRateMismatch'
                        : 'setting.playbackStyleExclusiveAuto',
                )}
            </Text>
        </Stack>
    );
};

const useTransitionRateMismatch = () =>
    useSyncExternalStore(subscribeNativeTransitionRateMismatch, nativeTransitionRateMismatch);

const TransitionStyleControl = ({
    disabled,
    onChange,
    rateMismatch,
    transitionType,
}: {
    disabled: boolean;
    onChange: (style: PlayerStyle) => void;
    rateMismatch: boolean;
    transitionType: PlayerStyle;
}) => {
    const { t } = useTranslation();

    const data = [
        {
            disabled: rateMismatch,
            label: t('setting.playbackStyle', { context: 'optionNormal' }),
            value: PlayerStyle.GAPLESS,
        },
        {
            disabled: rateMismatch,
            label: t('setting.playbackStyle', { context: 'optionCrossFade' }),
            value: PlayerStyle.CROSSFADE,
        },
        {
            label: t('setting.playbackStyle', { context: 'optionNone' }),
            value: PlayerStyle.NONE,
        },
    ];

    if (!isDesktop()) {
        return (
            <SegmentedControl
                data={data}
                disabled={disabled}
                onChange={(value) => onChange(value as PlayerStyle)}
                size="sm"
                value={transitionType === PlayerStyle.SMART ? PlayerStyle.GAPLESS : transitionType}
                w="100%"
            />
        );
    }

    return (
        <Select
            aria-label={t('setting.playbackStyle')}
            comboboxProps={{ withinPortal: false }}
            data={[
                ...data,
                {
                    disabled: rateMismatch,
                    label: t('setting.playbackStyle', { context: 'optionSmart' }),
                    value: PlayerStyle.SMART,
                },
            ]}
            disabled={disabled}
            onChange={(value) => {
                if (value) onChange(value as PlayerStyle);
            }}
            value={transitionType}
            width="100%"
        />
    );
};

export const CrossfadeStyleConfig = () => {
    const transitionDisabled = useTransitionControlDisabled('style');
    const rateMismatch = useTransitionRateMismatch();
    const { crossfadeStyle } = usePlayerProperties();
    const { setCrossfadeStyle } = usePlayerActions();

    return (
        <Select
            comboboxProps={{ withinPortal: false }}
            data={[
                { label: 'Linear', value: CrossfadeStyle.LINEAR },
                { label: 'Equal Power', value: CrossfadeStyle.EQUAL_POWER },
                { label: 'S-Curve', value: CrossfadeStyle.S_CURVE },
                { label: 'Exponential', value: CrossfadeStyle.EXPONENTIAL },
            ]}
            disabled={transitionDisabled || rateMismatch}
            onChange={(e) => {
                if (e) {
                    setCrossfadeStyle(e as CrossfadeStyle);
                }
            }}
            value={crossfadeStyle}
            width="100%"
        />
    );
};

export const CrossfadeDurationConfig = () => {
    const transitionDisabled = useTransitionControlDisabled('duration');
    const rateMismatch = useTransitionRateMismatch();
    const { crossfadeDuration } = usePlayerProperties();
    const { setCrossfadeDuration } = usePlayerActions();

    return (
        <Slider
            disabled={transitionDisabled || rateMismatch}
            marks={[
                { label: '3', value: 3 },
                { label: '6', value: 6 },
                { label: '9', value: 9 },
                { label: '12', value: 12 },
                { label: '15', value: 15 },
                { label: '18', value: 18 },
                { label: '21', value: 21 },
            ]}
            max={21}
            min={3}
            onChange={setCrossfadeDuration}
            onChangeEnd={setCrossfadeDuration}
            value={crossfadeDuration}
            w="100%"
        />
    );
};

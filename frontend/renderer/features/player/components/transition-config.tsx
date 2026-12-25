import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { isExclusiveOutputAvailableForDevice } from '/@/renderer/features/player/audio-player/native-output-support';
import {
    nativeTransitionRateMismatch,
    subscribeNativeTransitionRateMismatch,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { useTransitionControlDisabled } from '/@/renderer/features/player/hooks/use-transition-control-disabled';
import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import {
    usePlaybackSettings,
    usePlaybackType,
    usePlayerActions,
    usePlayerProperties,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';
import { CrossfadeStyle, PlayerStyle, PlayerType } from '/@/shared/types/types';

export const TransitionTypeConfig = () => {
    const { t } = useTranslation();
    const disabled = useTransitionControlDisabled('type');
    const { transitionType } = usePlayerProperties();
    const { setTransitionType } = usePlayerActions();
    const { mpvProperties, nativeAudioDeviceId } = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const playbackType = usePlaybackType();
    const isCasting = playbackType === PlayerType.DLNA;
    const automaticExclusive =
        isExclusiveOutputAvailableForDevice(nativeAudioDeviceId) &&
        isClientPlayback(playbackType) &&
        mpvProperties.audioExclusiveMode === 'yes' &&
        !mpvProperties.audioSampleRateHz;
    const rateMismatch = useTransitionRateMismatch();

    if (!automaticExclusive && !isCasting) {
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
            {isCasting ? (
                <LinkageNotice
                    actionLabel={t('linkage.stopDlnaCast')}
                    message={t('linkage.dlnaTransitionsUnavailable')}
                    onAction={() => void stopDlnaCast()}
                />
            ) : (
                <LinkageNotice
                    actionLabel={t('linkage.disableExclusiveMode')}
                    message={t(
                        rateMismatch
                            ? 'setting.playbackStyleRateMismatch'
                            : 'setting.playbackStyleExclusiveAuto',
                    )}
                    onAction={() =>
                        setSettings({
                            playback: { mpvProperties: { audioExclusiveMode: 'no' } },
                        })
                    }
                    onSecondaryAction={() =>
                        openSettingsModal({ sectionId: 'playback-audio', tab: 'playback' })
                    }
                    secondaryActionLabel={t('linkage.openAudioOutput')}
                />
            )}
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

    return (
        <Select
            aria-label={t('setting.playbackStyle')}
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
    const { t } = useTranslation();
    const transitionDisabled = useTransitionControlDisabled('style');
    const rateMismatch = useTransitionRateMismatch();
    const { crossfadeStyle } = usePlayerProperties();
    const { setCrossfadeStyle } = usePlayerActions();

    return (
        <Select
            data={[
                {
                    label: t('setting.crossfadeStyle_optionLinear', { defaultValue: 'Linear' }),
                    value: CrossfadeStyle.LINEAR,
                },
                {
                    label: t('setting.crossfadeStyle_optionEqualPower', {
                        defaultValue: 'Equal Power',
                    }),
                    value: CrossfadeStyle.EQUAL_POWER,
                },
                {
                    label: t('setting.crossfadeStyle_optionSCurve', { defaultValue: 'S-Curve' }),
                    value: CrossfadeStyle.S_CURVE,
                },
                {
                    label: t('setting.crossfadeStyle_optionExponential', {
                        defaultValue: 'Exponential',
                    }),
                    value: CrossfadeStyle.EXPONENTIAL,
                },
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

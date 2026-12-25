import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    CrossfadeDurationConfig,
    CrossfadeStyleConfig,
    TransitionTypeConfig,
} from '/@/renderer/features/player/components/transition-config';
import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { usePlaybackType, usePlayerActions, usePlayerProperties } from '/@/renderer/store';
import { PlayerRepeat, PlayerStyle, PlayerType } from '/@/shared/types/types';

export const TransitionSettings = memo(() => {
    const { t } = useTranslation();
    const { repeat, transitionType } = usePlayerProperties();
    const { setRepeat } = usePlayerActions();
    const playbackType = usePlaybackType();
    const isCasting = playbackType === PlayerType.DLNA;
    const isRepeatOne = repeat === PlayerRepeat.ONE && transitionType !== PlayerStyle.NONE;

    const transitionOptions: SettingOption[] = [
        {
            control: <TransitionTypeConfig />,
            description: t('setting.playbackStyle', {
                context: transitionType === PlayerStyle.SMART ? 'smartDescription' : 'description',
            }),
            title: t('setting.playbackStyle'),
        },
        {
            control: <CrossfadeStyleConfig />,
            description: t('setting.crossfadeStyle', { context: 'description' }),
            isHidden: transitionType !== PlayerStyle.CROSSFADE,
            title: t('setting.crossfadeStyle'),
        },
        {
            control: <CrossfadeDurationConfig />,
            description: t('setting.crossfadeDuration', { context: 'description' }),
            isHidden: transitionType !== PlayerStyle.CROSSFADE,
            title: t('setting.crossfadeDuration'),
        },
    ];

    const notice = isCasting ? (
        <LinkageNotice
            actionLabel={t('linkage.stopDlnaCast')}
            message={t('linkage.dlnaTransitionsUnavailable')}
            onAction={() => void stopDlnaCast()}
        />
    ) : isRepeatOne ? (
        <LinkageNotice
            actionLabel={t('linkage.turnOffRepeatOne')}
            message={t('linkage.repeatOneTransitionsPaused')}
            onAction={() => setRepeat(PlayerRepeat.NONE)}
        />
    ) : undefined;

    return (
        <SettingsSection
            extra={notice}
            options={transitionOptions}
            sectionId="playback-transition"
            title={t('setting.playbackStyle')}
        />
    );
});

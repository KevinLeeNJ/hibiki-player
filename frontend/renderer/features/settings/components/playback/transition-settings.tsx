import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    CrossfadeDurationConfig,
    CrossfadeStyleConfig,
    TransitionTypeConfig,
} from '/@/renderer/features/player/components/transition-config';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { usePlayerProperties } from '/@/renderer/store';
import { PlayerStyle } from '/@/shared/types/types';

export const TransitionSettings = memo(() => {
    const { t } = useTranslation();
    const { transitionType } = usePlayerProperties();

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

    return <SettingsSection options={transitionOptions} title={t('setting.playbackStyle')} />;
});

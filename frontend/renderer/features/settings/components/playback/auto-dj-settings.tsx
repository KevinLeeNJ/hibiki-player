import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import {
    AUTO_DJ_MODE,
    AUTO_DJ_STRATEGY,
    type AutoDJStrategy,
    useAutoDJSettings,
    useLocalRecommendationSettings,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';

export const AutoDJSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useAutoDJSettings();
    const { enabled: localRecEnabled } = useLocalRecommendationSettings();
    const { setSettings } = useSettingsStoreActions();

    const update = (autoDJ: Partial<typeof settings>) => setSettings({ autoDJ });
    const strategySelectData = [
        { label: t('setting.autoDJ_strategy_option_similar'), value: AUTO_DJ_STRATEGY.SIMILAR },
        {
            label: t('setting.autoDJ_strategy_option_library_random'),
            value: AUTO_DJ_STRATEGY.LIBRARY_RANDOM,
        },
    ];

    const toggle = (key: 'allowDuplicates' | 'enabled' | 'onlySimilar'): SettingOption => {
        const title = t(`setting.autoDJ_${key}`);
        return {
            control: (
                <Switch
                    aria-label={title}
                    checked={settings[key]}
                    onChange={(event) => update({ [key]: event.currentTarget.checked })}
                />
            ),
            description: key === 'enabled' ? '' : t(`setting.autoDJ_${key}_description`),
            isHidden: key !== 'enabled' && !settings.enabled,
            title,
        };
    };
    const strategy = (
        key: 'albumStrategy' | 'songStrategy',
        mode: 'albums' | 'songs',
    ): SettingOption => ({
        control: (
            <Select
                data={strategySelectData}
                onChange={(value) => {
                    if (value) update({ [key]: value as AutoDJStrategy });
                }}
                value={settings[key] ?? AUTO_DJ_STRATEGY.SIMILAR}
                w="100%"
            />
        ),
        description: '',
        isHidden: !settings.enabled || settings.mode !== mode,
        title: t(`setting.autoDJ_${key}`),
    });
    const count = (
        key: 'itemCount' | 'timing',
        max: number,
        description: string,
    ): SettingOption => {
        const title = t(`setting.autoDJ_${key}`);
        return {
            control: (
                <NumberInput
                    aria-label={title}
                    hideControls={false}
                    max={max}
                    min={1}
                    onChange={(value) => {
                        const n = Number(value);
                        if (Number.isFinite(n) && n >= 1) {
                            update({ [key]: Math.min(max, Math.round(n)) });
                        }
                    }}
                    value={Number(settings[key])}
                />
            ),
            description,
            isHidden: !settings.enabled,
            title,
        };
    };

    const activeStrategy =
        settings.mode === AUTO_DJ_MODE.ALBUMS
            ? (settings.albumStrategy ?? AUTO_DJ_STRATEGY.SIMILAR)
            : (settings.songStrategy ?? AUTO_DJ_STRATEGY.SIMILAR);
    const hideOnlySimilar = activeStrategy === AUTO_DJ_STRATEGY.LIBRARY_RANDOM;
    const needsAudioAnalysis =
        settings.enabled && activeStrategy === AUTO_DJ_STRATEGY.SIMILAR && !localRecEnabled;

    const autoDJOptions: SettingOption[] = [
        toggle('enabled'),
        {
            control: (
                <SegmentedControl
                    data={[
                        { label: t('setting.autoDJ_mode_songs'), value: AUTO_DJ_MODE.SONGS },
                        { label: t('setting.autoDJ_mode_albums'), value: AUTO_DJ_MODE.ALBUMS },
                    ]}
                    onChange={(value) => update({ mode: value as 'albums' | 'songs' })}
                    size="sm"
                    value={settings.mode}
                    w="100%"
                />
            ),
            description: t('setting.autoDJ_mode_description'),
            isHidden: !settings.enabled,
            title: t('setting.autoDJ_mode'),
        },
        strategy('songStrategy', 'songs'),
        strategy('albumStrategy', 'albums'),
        count('itemCount', 50, t('setting.autoDJ_itemCount_description')),
        count('timing', 5, t('setting.autoDJ_timing', { context: 'description' })),
        toggle('allowDuplicates'),
        { ...toggle('onlySimilar'), isHidden: !settings.enabled || hideOnlySimilar },
    ];
    return (
        <SettingsSection
            extra={
                needsAudioAnalysis ? (
                    <LinkageNotice
                        actionLabel={t('linkage.openAudioAnalysis')}
                        message={t('linkage.autoDjNeedsAudioAnalysis')}
                        onAction={() =>
                            openSettingsModal({ sectionId: 'playback-local-rec', tab: 'playback' })
                        }
                    />
                ) : undefined
            }
            options={autoDJOptions}
            sectionId="playback-auto-dj"
            title={t('setting.autoDJ')}
        />
    );
});

import type { RegionPreset } from '/@/renderer/features/settings/utils/region-presets';

import { closeAllModals } from '@mantine/modals';
import clsx from 'clsx';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './region-preset-settings.module.css';

import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { useRegionPreset, useSettingsStoreActions } from '/@/renderer/store';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';

interface RegionPresetCardsProps {
    onSelect?: (preset: RegionPreset) => void;
    selected?: null | RegionPreset;
}

export const RegionPresetCards = ({ onSelect, selected }: RegionPresetCardsProps) => {
    const { t } = useTranslation();

    const presets: Array<{
        description: string;
        features: string[];
        id: RegionPreset;
        title: string;
    }> = [
        {
            description: t('setting.regionPreset.china_description'),
            features: [
                t('setting.regionPreset.chinaFeatureStreaming'),
                t('setting.regionPreset.chinaFeatureLyrics'),
                t('setting.regionPreset.chinaFeatureLinks'),
            ],
            id: 'china',
            title: t('setting.regionPreset.china'),
        },
        {
            description: t('setting.regionPreset.global_description'),
            features: [
                t('setting.regionPreset.globalFeatureStreaming'),
                t('setting.regionPreset.globalFeatureLyrics'),
                t('setting.regionPreset.globalFeatureLinks'),
            ],
            id: 'global',
            title: t('setting.regionPreset.global'),
        },
    ];

    return (
        <div className={styles.grid}>
            {presets.map((preset) => {
                const isActive = selected === preset.id;
                return (
                    <button
                        aria-pressed={isActive}
                        className={clsx(styles.presetCard, isActive && styles.presetCardActive)}
                        key={preset.id}
                        onClick={() => onSelect?.(preset.id)}
                        type="button"
                    >
                        <div className={styles.presetHeader}>
                            <span className={styles.presetTitle}>{preset.title}</span>
                            {isActive && (
                                <Badge size="xs" variant="filled">
                                    {t('setting.regionPreset.active')}
                                </Badge>
                            )}
                        </div>
                        <span className={styles.presetDesc}>{preset.description}</span>
                        <ul className={styles.featureList}>
                            {preset.features.map((feat) => (
                                <li className={styles.featureItem} key={feat}>
                                    <Icon icon="check" size="xs" />
                                    <span>{feat}</span>
                                </li>
                            ))}
                        </ul>
                    </button>
                );
            })}
        </div>
    );
};

export const RegionPresetSettings = memo(() => {
    const { t } = useTranslation();
    const regionPreset = useRegionPreset();
    const { applyRegionPreset, startOnboardingTour } = useSettingsStoreActions();
    const { search: keyword } = useSettingSearchStore();
    const normalized = keyword.trim().toLocaleLowerCase();

    const title = t('setting.regionPreset.sectionTitle');
    const replayTitle = t('setting.regionPreset.replayTour');

    if (
        normalized &&
        !title.toLocaleLowerCase().includes(normalized) &&
        !replayTitle.toLocaleLowerCase().includes(normalized) &&
        !t('setting.regionPreset.china').toLocaleLowerCase().includes(normalized) &&
        !t('setting.regionPreset.global').toLocaleLowerCase().includes(normalized)
    ) {
        return null;
    }

    const handleApply = (preset: RegionPreset) => {
        applyRegionPreset(preset);
        toast.success({
            message: t('setting.regionPreset.applied', {
                preset:
                    preset === 'china'
                        ? t('setting.regionPreset.china')
                        : t('setting.regionPreset.global'),
            }),
        });
    };

    const handleReplayTour = () => {
        closeAllModals();
        startOnboardingTour();
    };

    return (
        <SettingCard subtitle={t('setting.regionPreset.sectionSubtitle')} title={title}>
            <div style={{ padding: '8px 0' }}>
                <RegionPresetCards onSelect={handleApply} selected={regionPreset} />
            </div>
            <SettingRow
                control={
                    <Button onClick={handleReplayTour} size="compact-sm" variant="default">
                        {t('setting.regionPreset.replayTourButton')}
                    </Button>
                }
                description={t('setting.regionPreset.replayTour_description')}
                title={replayTitle}
            />
        </SettingCard>
    );
});

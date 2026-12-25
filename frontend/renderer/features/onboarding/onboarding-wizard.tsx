import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './onboarding-wizard.module.css';

import { languages } from '/@/i18n/i18n';
import { AddServerForm } from '/@/renderer/features/servers/components/add-server-form';
import { RegionPresetCards } from '/@/renderer/features/settings/components/general/region-preset-settings';
import {
    getDefaultRegionPresetForLanguage,
    type RegionPreset,
} from '/@/renderer/features/settings/utils/region-presets';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';

export const OnboardingWizard = () => {
    const { i18n, t } = useTranslation();
    const general = useGeneralSettings();
    const { applyRegionPreset, setOnboarding, setSettings } = useSettingsStoreActions();

    const [step, setStep] = useState<1 | 2>(1);
    const [selectedPreset, setSelectedPreset] = useState<RegionPreset>(() =>
        getDefaultRegionPresetForLanguage(general.language || i18n.language || 'en'),
    );

    const handleLanguageChange = (value: null | string) => {
        if (!value) return;
        setSettings({
            general: {
                ...general,
                language: value,
            },
        });
        void i18n.changeLanguage(value);
    };

    const handleNext = () => {
        applyRegionPreset(selectedPreset);
        setStep(2);
    };

    const handleServerAdded = () => {
        setOnboarding({
            completed: true,
            tourActive: true,
            tourCompleted: false,
            tourStep: 0,
        });
    };

    return (
        <div className={styles.wrapper} data-testid="onboarding-wizard">
            <div className={styles.card}>
                <div className={styles.topBar}>
                    <Badge size="sm" variant="light">
                        {t('onboarding.stepBadge', { current: step, total: 2 })}
                    </Badge>
                    <div aria-hidden="true" className={styles.steps}>
                        <span className={`${styles.stepDot} ${styles.stepDotActive}`} />
                        <span
                            className={`${styles.stepDot} ${step === 2 ? styles.stepDotActive : ''}`}
                        />
                    </div>
                </div>

                {step === 1 ? (
                    <>
                        <div className={styles.heading}>
                            <h1 className={styles.title}>{t('onboarding.welcomeTitle')}</h1>
                            <p className={styles.subtitle}>{t('onboarding.welcomeSubtitle')}</p>
                        </div>

                        <Stack gap="xs">
                            <span className={styles.sectionLabel}>
                                {t('onboarding.languageLabel')}
                            </span>
                            <Select
                                aria-label={t('onboarding.languageLabel')}
                                data={languages.map((lang) => ({
                                    label: `${lang.label} (${lang.value})`,
                                    value: lang.value,
                                }))}
                                onChange={handleLanguageChange}
                                value={general.language}
                            />
                        </Stack>

                        <Stack gap="xs">
                            <span className={styles.sectionLabel}>
                                {t('onboarding.presetLabel')}
                            </span>
                            <RegionPresetCards
                                onSelect={setSelectedPreset}
                                selected={selectedPreset}
                            />
                        </Stack>

                        <div
                            className={styles.highlightCard}
                            data-testid="onboarding-local-ai-card"
                        >
                            <div className={styles.highlightHeader}>
                                <span className={styles.highlightTitle}>
                                    <Icon icon="related" size="sm" />
                                    {t('onboarding.localAiTitle')}
                                </span>
                                <Badge size="xs" variant="light">
                                    {t('onboarding.localAiBadge')}
                                </Badge>
                            </div>
                            <p className={styles.highlightDesc}>
                                {t('onboarding.localAiDescription')}
                            </p>
                            <ul className={styles.highlightList}>
                                <li className={styles.highlightItem}>
                                    <Icon icon="check" size="xs" />
                                    <span>{t('onboarding.localAiFeatureAutoDj')}</span>
                                </li>
                                <li className={styles.highlightItem}>
                                    <Icon icon="check" size="xs" />
                                    <span>{t('onboarding.localAiFeatureGenres')}</span>
                                </li>
                                <li className={styles.highlightItem}>
                                    <Icon icon="check" size="xs" />
                                    <span>{t('onboarding.localAiFeaturePrivacy')}</span>
                                </li>
                            </ul>
                        </div>

                        <div className={styles.footer}>
                            <Button
                                onClick={handleNext}
                                rightSection={<Icon icon="arrowRight" size="sm" />}
                                variant="filled"
                            >
                                {t('onboarding.nextToLibrary')}
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        <div className={styles.heading}>
                            <h1 className={styles.title}>{t('onboarding.libraryTitle')}</h1>
                            <p className={styles.subtitle}>{t('onboarding.librarySubtitle')}</p>
                        </div>

                        <div className={styles.serverStep}>
                            <AddServerForm
                                onCancel={null}
                                onSuccess={handleServerAdded}
                                trapFocus={false}
                            />
                        </div>

                        <div className={styles.footer} style={{ justifyContent: 'flex-start' }}>
                            <Button
                                leftSection={<Icon icon="arrowLeft" size="sm" />}
                                onClick={() => setStep(1)}
                                variant="subtle"
                            >
                                {t('onboarding.back')}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

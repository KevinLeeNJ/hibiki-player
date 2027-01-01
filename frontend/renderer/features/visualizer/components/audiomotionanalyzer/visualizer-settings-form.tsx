import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { AUDIOMOTION_BUILT_IN_GRADIENTS, AUDIOMOTION_PRESETS } from './presets';

import { QuickSettingsShell } from '/@/renderer/features/settings/components/primitives/quick-settings-shell';
import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { useAudioMotionSettings, useSettingsStoreActions } from '/@/renderer/store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';

export const VisualizerSettingsForm = () => {
    const { t } = useTranslation();
    const ama = useAudioMotionSettings();
    const { setSettings } = useSettingsStoreActions();

    const gradientOptions = useMemo(
        () =>
            AUDIOMOTION_BUILT_IN_GRADIENTS.map((name) => ({
                label: name,
                value: name,
            })),
        [],
    );

    const amaPresetOptions = useMemo(
        () =>
            AUDIOMOTION_PRESETS.map((preset) => ({
                label: t(preset.labelKey as any),
                value: preset.id,
            })),
        [t],
    );

    const activePreset = AUDIOMOTION_PRESETS.find((p) => p.id === ama.presetId);

    return (
        <QuickSettingsShell title={t('page.fullscreenPlayer.visualizer')}>
            <SettingCard>
                <SettingRow
                    control={
                        <Select
                            data={amaPresetOptions}
                            onChange={(presetId) => {
                                const preset = AUDIOMOTION_PRESETS.find((p) => p.id === presetId);
                                if (!preset) return;
                                setSettings({
                                    visualizer: {
                                        audiomotionanalyzer: {
                                            ...preset.settings,
                                            presetId: preset.id,
                                        },
                                    },
                                });
                            }}
                            value={ama.presetId}
                            w={220}
                        />
                    }
                    description={activePreset ? t(activePreset.descriptionKey as any) : undefined}
                    title={t('visualizer.selectPreset')}
                />
                <SettingRow
                    control={
                        <SegmentedControl
                            data={[
                                { label: t('visualizer.colorModeCover'), value: 'cover' },
                                { label: t('visualizer.colorModeGradient'), value: 'gradient' },
                            ]}
                            onChange={(value) =>
                                setSettings({
                                    visualizer: {
                                        audiomotionanalyzer: {
                                            colorMode: value as 'cover' | 'gradient',
                                        },
                                    },
                                })
                            }
                            value={ama.colorMode}
                        />
                    }
                    description={t('visualizer.colorModeDescription')}
                    title={t('visualizer.colorMode')}
                />
                {ama.colorMode === 'gradient' && (
                    <SettingRow
                        control={
                            <Select
                                data={gradientOptions}
                                onChange={(gradient) => {
                                    if (!gradient) return;
                                    setSettings({
                                        visualizer: {
                                            audiomotionanalyzer: { gradient },
                                        },
                                    });
                                }}
                                value={ama.gradient}
                                w={220}
                            />
                        }
                        title={t('visualizer.gradient')}
                    />
                )}
                <SettingRow
                    control={
                        <Slider
                            label={(value) => `${Math.round(value * 100)}%`}
                            max={1}
                            min={0.1}
                            onChange={(opacity) =>
                                setSettings({
                                    visualizer: { audiomotionanalyzer: { opacity } },
                                })
                            }
                            step={0.05}
                            value={ama.opacity}
                            w={220}
                        />
                    }
                    title={t('visualizer.opacity')}
                />
            </SettingCard>
        </QuickSettingsShell>
    );
};

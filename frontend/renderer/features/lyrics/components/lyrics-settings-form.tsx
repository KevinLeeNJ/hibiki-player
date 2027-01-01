import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { languages } from '/@/i18n/i18n';
import { invalidateUpgradeableLyricsQueries } from '/@/renderer/features/lyrics/api/lyrics-api';
import { getLyricSourceOptions } from '/@/renderer/features/lyrics/utils/lyric-source-options';
import { CollapsibleAdvanced } from '/@/renderer/features/settings/components/primitives/collapsible-advanced';
import { QuickSettingsShell } from '/@/renderer/features/settings/components/primitives/quick-settings-shell';
import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { isDesktop as isDesktopRuntime } from '/@/renderer/platform/runtime';
import {
    useLyricsDisplaySettings,
    useLyricsSettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Switch } from '/@/shared/components/switch/switch';
import { LyricSource } from '/@/shared/types/domain-types';

interface LyricsSettingsFormProps {
    settingsKey: string;
}

const FONT_SIZE_MARKS = [
    { label: '8', value: 8 },
    { label: '24', value: 24 },
    { label: '48', value: 48 },
    { label: '72', value: 72 },
];

export const LyricsSettingsForm = ({ settingsKey }: LyricsSettingsFormProps) => {
    const { t } = useTranslation();
    const lyricsSettings = useLyricsSettings();
    const displaySettings = useLyricsDisplaySettings(settingsKey);
    const allLyricsDisplay = useSettingsStore((state) => state.lyricsDisplay);
    const { setSettings } = useSettingsStoreActions();

    const updateLyricsSetting = (updates: Partial<typeof lyricsSettings>) => {
        setSettings({
            lyrics: {
                ...lyricsSettings,
                ...updates,
            },
        });
    };

    const updateDisplaySetting = (updates: Partial<typeof displaySettings>) => {
        setSettings({
            lyricsDisplay: {
                ...allLyricsDisplay,
                [settingsKey]: {
                    ...displaySettings,
                    ...updates,
                },
            },
        });
    };

    const isDesktop = isDesktopRuntime();
    const canFetch = isDesktop && lyricsSettings.fetch;
    const hasTranslationProvider =
        isDesktop && Boolean(lyricsSettings.translationApiProvider?.trim());
    const lyricSourceOptions = useMemo(() => getLyricSourceOptions(t), [t]);

    return (
        <QuickSettingsShell title={t('page.setting.lyrics')}>
            <SettingCard title={t('page.setting.lyrics')}>
                {isDesktop && (
                    <SettingRow
                        control={
                            <Switch
                                aria-label={t('setting.preferLocalLyrics')}
                                checked={lyricsSettings.preferLocalLyrics}
                                onChange={(e) =>
                                    updateLyricsSetting({
                                        preferLocalLyrics: e.currentTarget.checked,
                                    })
                                }
                            />
                        }
                        description={t('setting.preferLocalLyrics', { context: 'description' })}
                        title={t('setting.preferLocalLyrics')}
                    />
                )}
                <SettingRow
                    control={
                        <Switch
                            aria-label={t('setting.pseudoKaraoke')}
                            checked={lyricsSettings.pseudoKaraoke ?? true}
                            onChange={(e) =>
                                updateLyricsSetting({
                                    pseudoKaraoke: e.currentTarget.checked,
                                })
                            }
                        />
                    }
                    description={t('setting.pseudoKaraoke', { context: 'description' })}
                    title={t('setting.pseudoKaraoke')}
                />
                {isDesktop && (
                    <SettingRow
                        control={
                            <Switch
                                aria-label={t('setting.lyricFetch')}
                                checked={lyricsSettings.fetch}
                                onChange={(e) =>
                                    updateLyricsSetting({ fetch: e.currentTarget.checked })
                                }
                            />
                        }
                        description={t('setting.lyricFetch', { context: 'description' })}
                        title={t('setting.lyricFetch')}
                    />
                )}
                {canFetch && (
                    <SettingRow
                        control={
                            <MultiSelect
                                aria-label={t('setting.lyricFetchProvider')}
                                clearable
                                data={lyricSourceOptions}
                                onChange={(values: string[]) => {
                                    updateLyricsSetting({
                                        sources: values.map((source) => source as LyricSource),
                                    });
                                    invalidateUpgradeableLyricsQueries();
                                }}
                                value={lyricsSettings.sources}
                            />
                        }
                        description={t('setting.lyricFetchProvider', { context: 'description' })}
                        title={t('setting.lyricFetchProvider')}
                    />
                )}
                {canFetch && (
                    <SettingRow
                        control={
                            <Switch
                                aria-label={t('setting.fetchTranslation')}
                                checked={lyricsSettings.fetchTranslation ?? false}
                                onChange={(e) =>
                                    updateLyricsSetting({
                                        fetchTranslation: e.currentTarget.checked,
                                    })
                                }
                            />
                        }
                        description={t('setting.fetchTranslation', { context: 'description' })}
                        title={t('setting.fetchTranslation')}
                    />
                )}
                <SettingRow
                    control={
                        <Switch
                            aria-label={t('setting.enableFurigana')}
                            checked={lyricsSettings.enableFurigana ?? false}
                            onChange={(e) =>
                                updateLyricsSetting({ enableFurigana: e.currentTarget.checked })
                            }
                        />
                    }
                    description={t('setting.enableFurigana', { context: 'description' })}
                    title={t('setting.enableFurigana')}
                />
                <SettingRow
                    control={
                        <Switch
                            aria-label={t('setting.enableRomaji')}
                            checked={lyricsSettings.enableRomaji ?? false}
                            onChange={(e) =>
                                updateLyricsSetting({ enableRomaji: e.currentTarget.checked })
                            }
                        />
                    }
                    description={t('setting.enableRomaji', { context: 'description' })}
                    title={t('setting.enableRomaji')}
                />
            </SettingCard>

            <SettingCard title={t('page.setting.lyricsDisplay')}>
                <SettingRow
                    control={
                        <Slider
                            defaultValue={displaySettings.fontSize}
                            label={(value) => `${value}px`}
                            marks={FONT_SIZE_MARKS}
                            max={72}
                            min={8}
                            onChangeEnd={(value) => updateDisplaySetting({ fontSize: value })}
                            step={1}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.lyricSizeSynchronized', {
                        context: 'description',
                    })}
                    title={`${t('page.fullscreenPlayer.config.lyricSize')} (${t('page.fullscreenPlayer.config.synchronized')})`}
                />
                <SettingRow
                    control={
                        <SegmentedControl
                            data={[
                                { label: t('common.left'), value: 'left' },
                                { label: t('common.center'), value: 'center' },
                                { label: t('common.right'), value: 'right' },
                            ]}
                            onChange={(value) =>
                                updateLyricsSetting({
                                    alignment: value as 'center' | 'left' | 'right',
                                })
                            }
                            value={lyricsSettings.alignment}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.lyricAlignment', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.lyricAlignment')}
                />
            </SettingCard>

            <CollapsibleAdvanced label={t('setting.advancedOptions')}>
                <SettingRow
                    control={
                        <NumberInput
                            defaultValue={lyricsSettings.delayMs}
                            onBlur={(e) =>
                                updateLyricsSetting({ delayMs: Number(e.currentTarget.value) })
                            }
                            step={10}
                        />
                    }
                    description={t('setting.lyricOffset', { context: 'description' })}
                    title={t('setting.lyricOffset')}
                />
                {canFetch && (
                    <SettingRow
                        control={
                            <Switch
                                aria-label={t('setting.ignoreTitleTranslation')}
                                checked={lyricsSettings.ignoreTitleTranslation}
                                onChange={(e) =>
                                    updateLyricsSetting({
                                        ignoreTitleTranslation: e.currentTarget.checked,
                                    })
                                }
                            />
                        }
                        description={t('setting.ignoreTitleTranslation', {
                            context: 'description',
                        })}
                        title={t('setting.ignoreTitleTranslation')}
                    />
                )}
                <SettingRow
                    control={
                        <Slider
                            defaultValue={displaySettings.fontSizeUnsync}
                            label={(value) => `${value}px`}
                            marks={FONT_SIZE_MARKS}
                            max={72}
                            min={8}
                            onChangeEnd={(value) => updateDisplaySetting({ fontSizeUnsync: value })}
                            step={1}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.lyricSizeUnsynchronized', {
                        context: 'description',
                    })}
                    title={`${t('page.fullscreenPlayer.config.lyricSize')} (${t('page.fullscreenPlayer.config.unsynchronized')})`}
                />
                <SettingRow
                    control={
                        <Slider
                            defaultValue={displaySettings.gapUnsync}
                            label={(value) => `${value}px`}
                            marks={[
                                { label: '0', value: 0 },
                                { label: '25', value: 25 },
                                { label: '50', value: 50 },
                            ]}
                            max={50}
                            min={0}
                            onChangeEnd={(value) => updateDisplaySetting({ gapUnsync: value })}
                            step={1}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.lyricGapUnsynchronized', {
                        context: 'description',
                    })}
                    title={`${t('page.fullscreenPlayer.config.lyricGap')} (${t('page.fullscreenPlayer.config.unsynchronized')})`}
                />
                <SettingRow
                    control={
                        <Slider
                            defaultValue={displaySettings.paddingLeft ?? 0}
                            label={(value) => `${value}%`}
                            marks={[
                                { label: '0', value: 0 },
                                { label: '25', value: 25 },
                                { label: '50', value: 50 },
                            ]}
                            max={50}
                            min={0}
                            onChangeEnd={(value) =>
                                updateDisplaySetting({ paddingLeft: value, paddingRight: value })
                            }
                            step={1}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.lyricPadding', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.lyricPadding')}
                />
                <SettingRow
                    control={
                        <Slider
                            defaultValue={lyricsSettings.followScrollAlignment ?? 0}
                            label={(value) => value.toString()}
                            marks={[
                                { label: '-50', value: -50 },
                                { label: '-25', value: -25 },
                                { label: '0', value: 0 },
                                { label: '25', value: 25 },
                                { label: '50', value: 50 },
                            ]}
                            max={50}
                            min={-50}
                            onChangeEnd={(value) =>
                                updateLyricsSetting({ followScrollAlignment: value })
                            }
                            step={1}
                        />
                    }
                    description={t('page.fullscreenPlayer.config.lyricFollowScrollAlignment', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.lyricFollowScrollAlignment')}
                />
                <SettingRow
                    control={
                        <Switch
                            aria-label={t('page.fullscreenPlayer.config.showLyricMatch')}
                            checked={lyricsSettings.showMatch}
                            onChange={(e) =>
                                updateLyricsSetting({ showMatch: e.currentTarget.checked })
                            }
                        />
                    }
                    description={t('page.fullscreenPlayer.config.showLyricMatch', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.showLyricMatch')}
                />
                <SettingRow
                    control={
                        <Switch
                            aria-label={t('page.fullscreenPlayer.config.showLyricProvider')}
                            checked={lyricsSettings.showProvider}
                            onChange={(e) =>
                                updateLyricsSetting({ showProvider: e.currentTarget.checked })
                            }
                        />
                    }
                    description={t('page.fullscreenPlayer.config.showLyricProvider', {
                        context: 'description',
                    })}
                    title={t('page.fullscreenPlayer.config.showLyricProvider')}
                />
                {isDesktop && (
                    <SettingRow
                        control={
                            <Select
                                clearable
                                data={['Microsoft Azure', 'Google Cloud']}
                                onChange={(value) =>
                                    updateLyricsSetting({ translationApiProvider: value })
                                }
                                value={lyricsSettings.translationApiProvider}
                            />
                        }
                        description={t('setting.translationApiProvider', {
                            context: 'description',
                        })}
                        title={t('setting.translationApiProvider')}
                    />
                )}
                {hasTranslationProvider && (
                    <SettingRow
                        control={
                            <Select
                                data={languages}
                                onChange={(value) =>
                                    updateLyricsSetting({ translationTargetLanguage: value })
                                }
                                value={lyricsSettings.translationTargetLanguage}
                            />
                        }
                        description={t('setting.translationTargetLanguage', {
                            context: 'description',
                        })}
                        title={t('setting.translationTargetLanguage')}
                    />
                )}
                {hasTranslationProvider && (
                    <SettingRow
                        control={
                            <PasswordInput
                                onChange={(e) =>
                                    updateLyricsSetting({
                                        translationApiKey: e.currentTarget.value,
                                    })
                                }
                                value={lyricsSettings.translationApiKey}
                            />
                        }
                        description={t('setting.translationApiKey', { context: 'description' })}
                        title={t('setting.translationApiKey')}
                    />
                )}
                {hasTranslationProvider && (
                    <SettingRow
                        control={
                            <Switch
                                aria-label={t('setting.enableAutoTranslation')}
                                checked={lyricsSettings.enableAutoTranslation}
                                disabled={
                                    !lyricsSettings.translationApiKey?.trim() ||
                                    !lyricsSettings.translationTargetLanguage?.trim()
                                }
                                onChange={(e) =>
                                    updateLyricsSetting({
                                        enableAutoTranslation: e.currentTarget.checked,
                                    })
                                }
                            />
                        }
                        description={
                            !lyricsSettings.translationApiKey?.trim() ||
                            !lyricsSettings.translationTargetLanguage?.trim()
                                ? t('linkage.lyricsAutoTranslateNeedsKey')
                                : t('setting.enableAutoTranslation', {
                                      context: 'description',
                                  })
                        }
                        title={t('setting.enableAutoTranslation')}
                    />
                )}
            </CollapsibleAdvanced>
        </QuickSettingsShell>
    );
};

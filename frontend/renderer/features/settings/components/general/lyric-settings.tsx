import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { languages } from '/@/i18n/i18n';
import { invalidateUpgradeableLyricsQueries } from '/@/renderer/features/lyrics/api/lyrics-api';
import { getLyricSourceOptions } from '/@/renderer/features/lyrics/utils/lyric-source-options';
import { CollapsibleAdvanced } from '/@/renderer/features/settings/components/primitives/collapsible-advanced';
import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { useLyricsSettings, useSettingsStoreActions } from '/@/renderer/store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { LyricSource } from '/@/shared/types/domain-types';

interface OptionItem {
    control: React.ReactNode;
    description: string;
    isHidden?: boolean;
    key: string;
    title: string;
}

const matchesSearch = (option: OptionItem, keyword: string, sectionTitle: string): boolean => {
    if (!keyword) return true;
    return (
        sectionTitle.toLocaleLowerCase().includes(keyword) ||
        option.title.toLocaleLowerCase().includes(keyword) ||
        option.description.toLocaleLowerCase().includes(keyword)
    );
};

export const LyricSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useLyricsSettings();
    const { setSettings } = useSettingsStoreActions();
    const { search } = useSettingSearchStore();
    const keyword = search.trim().toLocaleLowerCase();

    const updateSetting = (updates: Partial<typeof settings>) => {
        setSettings({
            lyrics: {
                ...settings,
                ...updates,
            },
        });
    };

    const canFetch = settings.fetch;
    const hasTranslationProvider = Boolean(settings.translationApiProvider?.trim());
    const lyricSourceOptions = useMemo(() => getLyricSourceOptions(t), [t]);
    const sectionTitle = t('page.setting.lyrics');

    const essentialOptions: OptionItem[] = [
        {
            control: (
                <Switch
                    aria-label={t('setting.preferLocalLyrics')}
                    checked={settings.preferLocalLyrics}
                    onChange={(e) => updateSetting({ preferLocalLyrics: e.currentTarget.checked })}
                />
            ),
            description: t('setting.preferLocalLyrics', { context: 'description' }),
            key: 'preferLocalLyrics',
            title: t('setting.preferLocalLyrics'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.lyricFetch')}
                    checked={settings.fetch}
                    onChange={(e) => updateSetting({ fetch: e.currentTarget.checked })}
                />
            ),
            description: t('setting.lyricFetch', { context: 'description' }),
            key: 'fetch',
            title: t('setting.lyricFetch'),
        },
        {
            control: (
                <MultiSelect
                    aria-label={t('setting.lyricFetchProvider')}
                    clearable
                    data={lyricSourceOptions}
                    onChange={(values: string[]) => {
                        updateSetting({ sources: values.map((source) => source as LyricSource) });
                        invalidateUpgradeableLyricsQueries();
                    }}
                    value={settings.sources}
                    width={300}
                />
            ),
            description: t('setting.lyricFetchProvider', { context: 'description' }),
            isHidden: !canFetch,
            key: 'sources',
            title: t('setting.lyricFetchProvider'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.fetchTranslation')}
                    checked={settings.fetchTranslation}
                    disabled={settings.sources.length === 0}
                    onChange={(e) => updateSetting({ fetchTranslation: e.currentTarget.checked })}
                />
            ),
            description:
                settings.sources.length === 0
                    ? t('linkage.lyricsFetchNeedsSources')
                    : t('setting.fetchTranslation', { context: 'description' }),
            isHidden: !canFetch,
            key: 'fetchTranslation',
            title: t('setting.fetchTranslation'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.enableFurigana')}
                    checked={settings.enableFurigana ?? false}
                    onChange={(e) => updateSetting({ enableFurigana: e.currentTarget.checked })}
                />
            ),
            description: t('setting.enableFurigana', { context: 'description' }),
            key: 'enableFurigana',
            title: t('setting.enableFurigana'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.enableRomaji')}
                    checked={settings.enableRomaji ?? false}
                    onChange={(e) => updateSetting({ enableRomaji: e.currentTarget.checked })}
                />
            ),
            description: t('setting.enableRomaji', { context: 'description' }),
            key: 'enableRomaji',
            title: t('setting.enableRomaji'),
        },
    ];

    const advancedOptions: OptionItem[] = [
        {
            control: (
                <NumberInput
                    defaultValue={settings.delayMs}
                    onBlur={(e) => updateSetting({ delayMs: Number(e.currentTarget.value) })}
                    step={10}
                    width={100}
                />
            ),
            description: t('setting.lyricOffset', { context: 'description' }),
            key: 'delayMs',
            title: t('setting.lyricOffset'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.ignoreTitleTranslation')}
                    checked={settings.ignoreTitleTranslation}
                    onChange={(e) =>
                        updateSetting({ ignoreTitleTranslation: e.currentTarget.checked })
                    }
                />
            ),
            description: t('setting.ignoreTitleTranslation', { context: 'description' }),
            isHidden: !canFetch,
            key: 'ignoreTitleTranslation',
            title: t('setting.ignoreTitleTranslation'),
        },
        {
            control: (
                <Select
                    clearable
                    data={['Microsoft Azure', 'Google Cloud']}
                    onChange={(value) => updateSetting({ translationApiProvider: value })}
                    value={settings.translationApiProvider}
                />
            ),
            description: t('setting.translationApiProvider', { context: 'description' }),
            key: 'translationApiProvider',
            title: t('setting.translationApiProvider'),
        },
        {
            control: (
                <Select
                    data={languages}
                    onChange={(value) => updateSetting({ translationTargetLanguage: value })}
                    value={settings.translationTargetLanguage}
                />
            ),
            description: t('setting.translationTargetLanguage', { context: 'description' }),
            isHidden: !hasTranslationProvider,
            key: 'translationTargetLanguage',
            title: t('setting.translationTargetLanguage'),
        },
        {
            control: (
                <PasswordInput
                    onChange={(e) => updateSetting({ translationApiKey: e.currentTarget.value })}
                    value={settings.translationApiKey}
                />
            ),
            description: t('setting.translationApiKey', { context: 'description' }),
            isHidden: !hasTranslationProvider,
            key: 'translationApiKey',
            title: t('setting.translationApiKey'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.enableAutoTranslation')}
                    checked={settings.enableAutoTranslation}
                    disabled={
                        !settings.translationApiKey?.trim() ||
                        !settings.translationTargetLanguage?.trim()
                    }
                    onChange={(e) =>
                        updateSetting({ enableAutoTranslation: e.currentTarget.checked })
                    }
                />
            ),
            description:
                !settings.translationApiKey?.trim() || !settings.translationTargetLanguage?.trim()
                    ? t('linkage.lyricsAutoTranslateNeedsKey')
                    : t('setting.enableAutoTranslation', { context: 'description' }),
            isHidden: !hasTranslationProvider,
            key: 'enableAutoTranslation',
            title: t('setting.enableAutoTranslation'),
        },
    ];

    const visibleEssential = essentialOptions.filter(
        (o) => !o.isHidden && matchesSearch(o, keyword, sectionTitle),
    );
    const visibleAdvanced = advancedOptions.filter(
        (o) => !o.isHidden && matchesSearch(o, keyword, sectionTitle),
    );

    if (visibleEssential.length === 0 && visibleAdvanced.length === 0) {
        return null;
    }

    return (
        <Stack gap="md">
            {visibleEssential.length > 0 && (
                <SettingCard sectionId="lyrics-main" title={sectionTitle}>
                    {visibleEssential.map((opt) => (
                        <SettingRow
                            control={opt.control}
                            description={opt.description}
                            key={opt.key}
                            title={opt.title}
                        />
                    ))}
                </SettingCard>
            )}
            {visibleAdvanced.length > 0 && (
                <CollapsibleAdvanced
                    count={visibleAdvanced.length}
                    defaultOpen={keyword.length > 0}
                    key={keyword.length > 0 ? 'open' : 'closed'}
                    label={t('setting.advancedOptions')}
                >
                    {visibleAdvanced.map((opt) => (
                        <SettingRow
                            control={opt.control}
                            description={opt.description}
                            key={opt.key}
                            title={opt.title}
                        />
                    ))}
                </CollapsibleAdvanced>
            )}
        </Stack>
    );
});

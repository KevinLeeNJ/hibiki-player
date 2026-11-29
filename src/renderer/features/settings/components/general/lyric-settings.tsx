import isElectron from 'is-electron';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { languages } from '/@/i18n/i18n';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import {
    useLyricsDisplaySettings,
    useLyricsSettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { LyricSource } from '/@/shared/types/domain-types';

export const LyricSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useLyricsSettings();
    const displaySettings = useLyricsDisplaySettings('default');
    const allLyricsDisplay = useSettingsStore((state) => state.lyricsDisplay);
    const { setSettings } = useSettingsStoreActions();

    const updateSetting = (updates: Partial<typeof settings>) => {
        setSettings({
            lyrics: {
                ...settings,
                ...updates,
            },
        });
    };

    const updateDisplaySetting = (updates: Partial<typeof displaySettings>) => {
        setSettings({
            lyricsDisplay: {
                ...allLyricsDisplay,
                default: {
                    ...displaySettings,
                    ...updates,
                },
            },
        });
    };

    const lyricOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label="Prefer local lyrics"
                    checked={settings.preferLocalLyrics}
                    onChange={(e) => updateSetting({ preferLocalLyrics: e.currentTarget.checked })}
                />
            ),
            description: t('setting.preferLocalLyrics', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.preferLocalLyrics'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable fetching lyrics"
                    checked={settings.fetch}
                    onChange={(e) => updateSetting({ fetch: e.currentTarget.checked })}
                />
            ),
            description: t('setting.lyricFetch', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.lyricFetch'),
        },
        {
            control: (
                <MultiSelect
                    aria-label="Lyric providers"
                    clearable
                    data={Object.values(LyricSource)}
                    defaultValue={settings.sources}
                    onChange={(e: string[]) => {
                        updateSetting({ sources: e.map((source) => source as LyricSource) });
                    }}
                    width={300}
                />
            ),
            description: t('setting.lyricFetchProvider', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.lyricFetchProvider'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable furigana generation"
                    checked={settings.enableFurigana ?? false}
                    onChange={(e) => updateSetting({ enableFurigana: e.currentTarget.checked })}
                />
            ),
            description: t('setting.enableFurigana', {
                context: 'description',
            }),
            title: t('setting.enableFurigana'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable romaji generation"
                    checked={settings.enableRomaji ?? false}
                    onChange={(e) => updateSetting({ enableRomaji: e.currentTarget.checked })}
                />
            ),
            description: t('setting.enableRomaji', {
                context: 'description',
            }),
            title: t('setting.enableRomaji'),
        },
        {
            control: (
                <Switch
                    aria-label="Fetch translated lyrics"
                    checked={settings.fetchTranslation}
                    onChange={(e) => {
                        updateSetting({ fetchTranslation: e.currentTarget.checked });
                    }}
                />
            ),
            description: t('setting.fetchTranslation', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.fetchTranslation'),
        },
        {
            control: (
                <Switch
                    aria-label="Ignore translated title when matching"
                    checked={settings.ignoreTitleTranslation}
                    onChange={(e) =>
                        updateSetting({ ignoreTitleTranslation: e.currentTarget.checked })
                    }
                />
            ),
            description: t('setting.ignoreTitleTranslation', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.ignoreTitleTranslation'),
        },
        {
            control: (
                <NumberInput
                    defaultValue={settings.delayMs}
                    onBlur={(e) => {
                        const value = Number(e.currentTarget.value);
                        updateSetting({ delayMs: value });
                    }}
                    step={10}
                    width={100}
                />
            ),
            description: t('setting.lyricOffset', {
                context: 'description',
            }),
            title: t('setting.lyricOffset'),
        },
        {
            control: (
                <Select
                    data={languages}
                    onChange={(value) => {
                        updateSetting({ translationTargetLanguage: value });
                    }}
                    value={settings.translationTargetLanguage}
                />
            ),
            description: t('setting.translationTargetLanguage', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.translationTargetLanguage'),
        },
        {
            control: (
                <Select
                    clearable
                    data={['Microsoft Azure', 'Google Cloud']}
                    onChange={(value) => {
                        updateSetting({ translationApiProvider: value });
                    }}
                    value={settings.translationApiProvider}
                />
            ),
            description: t('setting.translationApiProvider', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.translationApiProvider'),
        },
        {
            control: (
                <TextInput
                    onChange={(e) => {
                        updateSetting({ translationApiKey: e.currentTarget.value });
                    }}
                    value={settings.translationApiKey}
                />
            ),
            description: t('setting.translationApiKey', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.translationApiKey'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable auto translation"
                    checked={settings.enableAutoTranslation}
                    onChange={(e) =>
                        updateSetting({ enableAutoTranslation: e.currentTarget.checked })
                    }
                />
            ),
            description: t('setting.enableAutoTranslation', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.enableAutoTranslation'),
        },
        {
            control: (
                <SegmentedControl
                    data={[
                        { label: t('common.left'), value: 'left' },
                        { label: t('common.center'), value: 'center' },
                        { label: t('common.right'), value: 'right' },
                    ]}
                    onChange={(value) =>
                        updateSetting({ alignment: value as 'center' | 'left' | 'right' })
                    }
                    value={settings.alignment}
                    w={240}
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricAlignment', {
                context: 'description',
            }),
            title: t('page.fullscreenPlayer.config.lyricAlignment'),
        },
        {
            control: (
                <Slider
                    label={(value) => value.toString()}
                    marks={[
                        { label: '-50', value: -50 },
                        { label: '0', value: 0 },
                        { label: '50', value: 50 },
                    ]}
                    max={50}
                    min={-50}
                    onChange={(value) => updateSetting({ followScrollAlignment: value })}
                    step={1}
                    value={settings.followScrollAlignment ?? 0}
                    w={220}
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricFollowScrollAlignment', {
                context: 'description',
            }),
            title: t('page.fullscreenPlayer.config.lyricFollowScrollAlignment'),
        },
        {
            control: (
                <Switch
                    aria-label={t('page.fullscreenPlayer.config.showLyricMatch')}
                    checked={settings.showMatch}
                    onChange={(e) => updateSetting({ showMatch: e.currentTarget.checked })}
                />
            ),
            description: t('page.fullscreenPlayer.config.showLyricMatch', {
                context: 'description',
            }),
            title: t('page.fullscreenPlayer.config.showLyricMatch'),
        },
        {
            control: (
                <Switch
                    aria-label={t('page.fullscreenPlayer.config.showLyricProvider')}
                    checked={settings.showProvider}
                    onChange={(e) => updateSetting({ showProvider: e.currentTarget.checked })}
                />
            ),
            description: t('page.fullscreenPlayer.config.showLyricProvider', {
                context: 'description',
            }),
            title: t('page.fullscreenPlayer.config.showLyricProvider'),
        },
        {
            control: (
                <Slider
                    label={(value) => `${value}px`}
                    marks={[
                        { label: '8', value: 8 },
                        { label: '24', value: 24 },
                        { label: '48', value: 48 },
                        { label: '72', value: 72 },
                    ]}
                    max={72}
                    min={8}
                    onChange={(value) => updateDisplaySetting({ fontSize: value })}
                    step={1}
                    value={displaySettings.fontSize}
                    w={220}
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricSizeSynchronized', {
                context: 'description',
            }),
            title: `${t('page.fullscreenPlayer.config.lyricSize')} (${t('page.fullscreenPlayer.config.synchronized')})`,
        },
        {
            control: (
                <Slider
                    label={(value) => `${value}px`}
                    marks={[
                        { label: '8', value: 8 },
                        { label: '24', value: 24 },
                        { label: '48', value: 48 },
                        { label: '72', value: 72 },
                    ]}
                    max={72}
                    min={8}
                    onChange={(value) => updateDisplaySetting({ fontSizeUnsync: value })}
                    step={1}
                    value={displaySettings.fontSizeUnsync}
                    w={220}
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricSizeUnsynchronized', {
                context: 'description',
            }),
            title: `${t('page.fullscreenPlayer.config.lyricSize')} (${t('page.fullscreenPlayer.config.unsynchronized')})`,
        },
        {
            control: (
                <Slider
                    label={(value) => `${value}px`}
                    marks={[
                        { label: '0', value: 0 },
                        { label: '25', value: 25 },
                        { label: '50', value: 50 },
                    ]}
                    max={50}
                    min={0}
                    onChange={(value) => updateDisplaySetting({ gapUnsync: value })}
                    step={1}
                    value={displaySettings.gapUnsync}
                    w={220}
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricGapUnsynchronized', {
                context: 'description',
            }),
            title: `${t('page.fullscreenPlayer.config.lyricGap')} (${t('page.fullscreenPlayer.config.unsynchronized')})`,
        },
        {
            control: (
                <Slider
                    label={(value) => `${value}%`}
                    marks={[
                        { label: '0', value: 0 },
                        { label: '25', value: 25 },
                        { label: '50', value: 50 },
                    ]}
                    max={50}
                    min={0}
                    onChange={(value) => updateDisplaySetting({ paddingLeft: value })}
                    step={1}
                    value={displaySettings.paddingLeft ?? 0}
                    w={220}
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricPaddingLeft', {
                context: 'description',
            }),
            title: t('page.fullscreenPlayer.config.lyricPaddingLeft'),
        },
        {
            control: (
                <Slider
                    label={(value) => `${value}%`}
                    marks={[
                        { label: '0', value: 0 },
                        { label: '25', value: 25 },
                        { label: '50', value: 50 },
                    ]}
                    max={50}
                    min={0}
                    onChange={(value) => updateDisplaySetting({ paddingRight: value })}
                    step={1}
                    value={displaySettings.paddingRight ?? 0}
                    w={220}
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricPaddingRight', {
                context: 'description',
            }),
            title: t('page.fullscreenPlayer.config.lyricPaddingRight'),
        },
    ];

    return <SettingsSection options={lyricOptions} title={t('page.setting.lyrics')} />;
});

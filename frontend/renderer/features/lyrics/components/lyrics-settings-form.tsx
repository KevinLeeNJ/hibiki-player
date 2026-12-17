import { useTranslation } from 'react-i18next';

import {
    ListConfigBooleanControl,
    ListConfigTable,
} from '/@/renderer/features/shared/components/list-config-menu';
import {
    useLyricsDisplaySettings,
    useLyricsSettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { Fieldset } from '/@/shared/components/fieldset/fieldset';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';

interface LyricsSettingsFormProps {
    settingsKey: string;
}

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

    const displayOptions = [
        {
            component: (
                <Slider
                    defaultValue={displaySettings.fontSize}
                    label={(value) => `${value}px`}
                    marks={[
                        { label: '8', value: 8 },
                        { label: '24', value: 24 },
                        { label: '48', value: 48 },
                        { label: '72', value: 72 },
                    ]}
                    max={72}
                    min={8}
                    onChangeEnd={(value) => {
                        updateDisplaySetting({ fontSize: value, fontSizeUnsync: value });
                    }}
                    step={1}
                    w="100%"
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricSizeUnified', {
                context: 'description',
            }),
            id: 'fontSize',
            label: t('page.fullscreenPlayer.config.lyricSize'),
        },
        {
            component: (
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
                    onChangeEnd={(value) => {
                        updateDisplaySetting({ paddingLeft: value, paddingRight: value });
                    }}
                    step={1}
                    w="100%"
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricPadding', {
                context: 'description',
            }),
            id: 'padding',
            label: t('page.fullscreenPlayer.config.lyricPadding'),
        },
        {
            component: (
                <SegmentedControl
                    data={[
                        { label: t('common.left'), value: 'left' },
                        {
                            label: t('common.center'),
                            value: 'center',
                        },
                        { label: t('common.right'), value: 'right' },
                    ]}
                    onChange={(value) =>
                        updateLyricsSetting({ alignment: value as 'center' | 'left' | 'right' })
                    }
                    value={lyricsSettings.alignment}
                    w="100%"
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricAlignment', {
                context: 'description',
            }),
            id: 'alignment',
            label: t('page.fullscreenPlayer.config.lyricAlignment'),
        },
        {
            component: (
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
                    onChangeEnd={(value) => {
                        updateLyricsSetting({ followScrollAlignment: value });
                    }}
                    step={1}
                    w="100%"
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricFollowScrollAlignment', {
                context: 'description',
            }),
            id: 'followScrollAlignment',
            label: t('page.fullscreenPlayer.config.lyricFollowScrollAlignment'),
        },
        {
            component: (
                <ListConfigBooleanControl
                    onChange={(value) => updateLyricsSetting({ showMatch: value })}
                    value={lyricsSettings.showMatch}
                />
            ),
            description: t('page.fullscreenPlayer.config.showLyricMatch', {
                context: 'description',
            }),
            id: 'showMatch',
            label: t('page.fullscreenPlayer.config.showLyricMatch'),
        },
        {
            component: (
                <ListConfigBooleanControl
                    onChange={(value) => updateLyricsSetting({ showProvider: value })}
                    value={lyricsSettings.showProvider}
                />
            ),
            description: t('page.fullscreenPlayer.config.showLyricProvider', {
                context: 'description',
            }),
            id: 'showProvider',
            label: t('page.fullscreenPlayer.config.showLyricProvider'),
        },
    ];

    const lyricOptions = [
        {
            component: (
                <NumberInput
                    defaultValue={lyricsSettings.delayMs}
                    onBlur={(e) => {
                        const value = Number(e.currentTarget.value);
                        updateLyricsSetting({ delayMs: value });
                    }}
                    step={10}
                    width={100}
                />
            ),
            description: t('setting.lyricOffset', {
                context: 'description',
            }),
            id: 'delayMs',
            label: t('setting.lyricOffset'),
        },
        {
            component: (
                <ListConfigBooleanControl
                    onChange={(value) => updateLyricsSetting({ enableFurigana: value })}
                    value={lyricsSettings.enableFurigana ?? false}
                />
            ),
            description: t('setting.enableFurigana', {
                context: 'description',
            }),
            id: 'enableFurigana',
            label: t('setting.enableFurigana'),
        },
        {
            component: (
                <ListConfigBooleanControl
                    onChange={(value) => updateLyricsSetting({ enableRomaji: value })}
                    value={lyricsSettings.enableRomaji ?? false}
                />
            ),
            description: t('setting.enableRomaji', {
                context: 'description',
            }),
            id: 'enableRomaji',
            label: t('setting.enableRomaji'),
        },
        {
            component: (
                <ListConfigBooleanControl
                    onChange={(value) => updateLyricsSetting({ fetchTranslation: value })}
                    value={lyricsSettings.fetchTranslation ?? false}
                />
            ),
            description: t('setting.fetchTranslation', {
                context: 'description',
            }),
            id: 'fetchTranslation',
            label: t('setting.fetchTranslation'),
        },
    ];

    return (
        <Stack gap="sm">
            <Fieldset legend={t('page.setting.lyrics')}>
                <ListConfigTable options={lyricOptions} />
            </Fieldset>
            <Fieldset legend={t('page.setting.lyricsDisplay')}>
                <ListConfigTable options={displayOptions} />
            </Fieldset>
        </Stack>
    );
};

import { ChangeEvent, memo } from 'react';
import { useTranslation } from 'react-i18next';

import { useVisualizerExclusiveBlocked } from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import { SidebarReorder } from '/@/renderer/features/settings/components/general/sidebar-reorder';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';

type PlaylistMode = 'compact' | 'expanded';

export const SidebarSettings = memo(() => {
    const { t } = useTranslation();
    const visualizerBlocked = useVisualizerExclusiveBlocked();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();

    const handleSetSidebarPlaylistList = (e: ChangeEvent<HTMLInputElement>) => {
        setSettings({
            general: {
                sidebarPlaylistList: e.target.checked,
            },
        });
    };

    const handleSetSidebarPlaylistSorting = (e: ChangeEvent<HTMLInputElement>) => {
        setSettings({
            general: {
                sidebarPlaylistSorting: e.target.checked,
            },
        });
    };

    const handleSetSidebarCollapsedNavigation = (e: ChangeEvent<HTMLInputElement>) => {
        setSettings({
            general: {
                sidebarCollapsedNavigation: e.target.checked,
            },
        });
    };

    const playlistModeOptions: Array<{ label: string; value: PlaylistMode }> = [
        {
            label: t('setting.sidebarPlaylistMode_optionCompact', {
                postProcess: 'sentenceCase',
            }),
            value: 'compact',
        },
        {
            label: t('setting.sidebarPlaylistMode_optionExpanded', {
                postProcess: 'sentenceCase',
            }),
            value: 'expanded',
        },
    ];

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={settings.sidebarPlaylistList}
                    onChange={handleSetSidebarPlaylistList}
                />
            ),
            description: t('setting.sidebarPlaylistList', {
                context: 'description',
            }),
            title: t('setting.sidebarPlaylistList'),
        },
        {
            control: (
                <Switch
                    checked={settings.sidebarPlaylistSorting}
                    onChange={handleSetSidebarPlaylistSorting}
                />
            ),
            description: t('setting.sidebarPlaylistSorting', {
                context: 'description',
            }),
            isHidden: !settings.sidebarPlaylistList,
            title: t('setting.sidebarPlaylistSorting'),
        },
        {
            control: (
                <Select
                    data={playlistModeOptions}
                    onChange={(value) => {
                        if (!value) return;
                        setSettings({
                            general: {
                                sidebarPlaylistMode: value as PlaylistMode,
                            },
                        });
                    }}
                    value={settings.sidebarPlaylistMode}
                    width={200}
                />
            ),
            description: t('setting.sidebarPlaylistMode', {
                context: 'description',
                postProcess: 'sentenceCase',
            }),
            isHidden: !settings.sidebarPlaylistList,
            title: t('setting.sidebarPlaylistMode', { postProcess: 'sentenceCase' }),
        },
        {
            control: (
                <Switch
                    checked={settings.sidebarCollapsedNavigation}
                    onChange={handleSetSidebarCollapsedNavigation}
                />
            ),
            description: t('setting.sidebarCollapsedNavigation', {
                context: 'description',
            }),
            title: t('setting.sidebarCollapsedNavigation'),
        },
        {
            control: (
                <Switch
                    aria-label="Show play queue in sidebar"
                    defaultChecked={settings.showQueueInSidebar}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                showQueueInSidebar: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.showQueueInSidebar', {
                context: 'description',
            }),
            title: t('setting.showQueueInSidebar'),
        },
        {
            control: (
                <Switch
                    aria-label="Show lyrics in attached play queue"
                    defaultChecked={settings.showLyricsInSidebar}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                showLyricsInSidebar: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.showLyricsInSidebar', {
                context: 'description',
            }),
            title: t('setting.showLyricsInSidebar'),
        },
        {
            control: (
                <Switch
                    aria-label="Show visualizer in sidebar"
                    defaultChecked={settings.showVisualizerInSidebar}
                    disabled={visualizerBlocked}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                showVisualizerInSidebar: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: visualizerBlocked
                ? t('visualizer.exclusiveUnavailable')
                : t('setting.showVisualizerInSidebar', {
                      context: 'description',
                  }),
            title: t('setting.showVisualizerInSidebar'),
        },
        {
            control: (
                <Switch
                    aria-label="Combine lyrics and visualizer"
                    defaultChecked={settings.combinedLyricsAndVisualizer}
                    disabled={visualizerBlocked}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                combinedLyricsAndVisualizer: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: visualizerBlocked
                ? t('visualizer.exclusiveUnavailable')
                : t('setting.combinedLyricsAndVisualizer', {
                      context: 'description',
                  }),
            title: t('setting.combinedLyricsAndVisualizer'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle sidebar image enabled"
                    defaultChecked={settings.sidebarImageEnabled}
                    onChange={(e) =>
                        setSettings({
                            general: {
                                sidebarImageEnabled: e.currentTarget.checked,
                            },
                        })
                    }
                />
            ),
            description: t('setting.sidebarImageEnabled', {
                context: 'description',
            }),
            title: t('setting.sidebarImageEnabled'),
        },
    ];

    return (
        <SettingsSection
            extra={<SidebarReorder />}
            options={options}
            title={t('page.setting.sidebar')}
        />
    );
});

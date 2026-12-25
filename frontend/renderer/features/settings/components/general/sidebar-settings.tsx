import { ChangeEvent, memo } from 'react';
import { useTranslation } from 'react-i18next';

import { useVisualizerBlockReason } from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import { SidebarReorder } from '/@/renderer/features/settings/components/general/sidebar-reorder';
import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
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
    const visualizerBlockReason = useVisualizerBlockReason();
    const visualizerBlocked = visualizerBlockReason !== null;
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();
    const sidebarPanelsBlocked = settings.sideQueueType !== 'sideQueue';
    const combineNeedsBoth =
        !sidebarPanelsBlocked &&
        !visualizerBlocked &&
        (!settings.showLyricsInSidebar || !settings.showVisualizerInSidebar);
    const visualizerReasonText =
        visualizerBlockReason === 'dlna'
            ? t('linkage.dlnaVisualizerUnavailable')
            : t('visualizer.exclusiveUnavailable');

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
                    checked={settings.showQueueInSidebar}
                    disabled={sidebarPanelsBlocked}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                showQueueInSidebar: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: sidebarPanelsBlocked
                ? t('linkage.sidebarRequiresAttached')
                : t('setting.showQueueInSidebar', {
                      context: 'description',
                  }),
            title: t('setting.showQueueInSidebar'),
        },
        {
            control: (
                <Switch
                    aria-label="Show lyrics in attached play queue"
                    checked={settings.showLyricsInSidebar}
                    disabled={sidebarPanelsBlocked}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                showLyricsInSidebar: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: sidebarPanelsBlocked
                ? t('linkage.sidebarRequiresAttached')
                : t('setting.showLyricsInSidebar', {
                      context: 'description',
                  }),
            title: t('setting.showLyricsInSidebar'),
        },
        {
            control: (
                <Switch
                    aria-label="Show visualizer in sidebar"
                    checked={settings.showVisualizerInSidebar}
                    disabled={sidebarPanelsBlocked || visualizerBlocked}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                showVisualizerInSidebar: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: sidebarPanelsBlocked
                ? t('linkage.sidebarRequiresAttached')
                : visualizerBlocked
                  ? visualizerReasonText
                  : t('setting.showVisualizerInSidebar', {
                        context: 'description',
                    }),
            title: t('setting.showVisualizerInSidebar'),
        },
        {
            control: (
                <Switch
                    aria-label="Combine lyrics and visualizer"
                    checked={settings.combinedLyricsAndVisualizer}
                    disabled={sidebarPanelsBlocked || visualizerBlocked || combineNeedsBoth}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                combinedLyricsAndVisualizer: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: sidebarPanelsBlocked
                ? t('linkage.sidebarRequiresAttached')
                : visualizerBlocked
                  ? visualizerReasonText
                  : combineNeedsBoth
                    ? t('linkage.combineRequiresBoth')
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

    const linkageNotice = sidebarPanelsBlocked ? (
        <LinkageNotice
            actionLabel={t('linkage.switchToAttachedSidebar')}
            message={t('linkage.sidebarRequiresAttached')}
            onAction={() => setSettings({ general: { sideQueueType: 'sideQueue' } })}
        />
    ) : visualizerBlocked ? (
        <LinkageNotice
            actionLabel={
                visualizerBlockReason === 'dlna'
                    ? t('linkage.stopDlnaCast')
                    : t('linkage.disableExclusiveMode')
            }
            message={visualizerReasonText}
            onAction={() => {
                if (visualizerBlockReason === 'dlna') {
                    void stopDlnaCast();
                } else {
                    setSettings({
                        playback: { mpvProperties: { audioExclusiveMode: 'no' } },
                    });
                }
            }}
        />
    ) : combineNeedsBoth ? (
        <LinkageNotice
            actionLabel={t('linkage.enableBoth')}
            message={t('linkage.combineRequiresBoth')}
            onAction={() =>
                setSettings({
                    general: {
                        showLyricsInSidebar: true,
                        showVisualizerInSidebar: true,
                    },
                })
            }
        />
    ) : null;

    return (
        <SettingsSection
            extra={
                <>
                    {linkageNotice}
                    <SidebarReorder />
                </>
            }
            options={options}
            sectionId="appearance-sidebar"
            title={t('page.setting.sidebar')}
        />
    );
});

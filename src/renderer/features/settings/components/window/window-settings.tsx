import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useSettingsStoreActions, useWindowSettings } from '/@/renderer/store';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { Platform } from '/@/shared/types/types';

const WINDOW_BAR_OPTIONS = [
    { label: 'Web (hidden)', value: Platform.WEB },
    { label: 'Windows', value: Platform.WINDOWS },
    { label: 'macOS', value: Platform.MACOS },
    { label: 'Native', value: Platform.LINUX },
];

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export const WindowSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useWindowSettings();
    const { setSettings } = useSettingsStoreActions();

    const windowOptions: SettingOption[] = [
        {
            control: (
                <Select
                    data={WINDOW_BAR_OPTIONS}
                    disabled={!isDesktop()}
                    onChange={(e) => {
                        if (!e) return;

                        // Platform.LINUX is used as the native frame option regardless of the actual platform.
                        // On macOS, switching to/from Platform.MACOS also requires recreating the BrowserWindow
                        // because titleBarStyle ('hidden' vs frame: false / 'default') is constructor-only.
                        const previousWindowBarStyle = settings.windowBarStyle;
                        const isSwitchingToNative =
                            previousWindowBarStyle !== Platform.LINUX && e === Platform.LINUX;
                        const isSwitchingFromNative =
                            previousWindowBarStyle === Platform.LINUX && e !== Platform.LINUX;
                        const isMacHiddenTitleBarChange =
                            Boolean(getDesktopBridge()?.utils.isMacOS()) &&
                            previousWindowBarStyle !== e &&
                            (previousWindowBarStyle === Platform.MACOS || e === Platform.MACOS);
                        const requireRestart =
                            isSwitchingToNative ||
                            isSwitchingFromNative ||
                            isMacHiddenTitleBarChange;

                        if (requireRestart) {
                            openRestartRequiredToast();
                        }

                        localSettings?.set('window_window_bar_style', e as Platform);
                        setSettings({
                            window: {
                                windowBarStyle: e as Platform,
                            },
                        });
                    }}
                    value={settings.windowBarStyle}
                />
            ),
            description: t('setting.windowBarStyle', {
                context: 'description',
            }),
            isHidden: !isDesktop(),
            title: t('setting.windowBarStyle'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle track info in Window Bar"
                    defaultChecked={settings.windowBarTrackinfo}
                    onChange={(e) => {
                        if (!e) return;
                        setSettings({
                            window: {
                                windowBarTrackinfo: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.windowBarTrackinfo', {
                context: 'description',
            }),
            // tab is hidden entirely right now
            // but if it was shown we would want to show this option
            // as it also controls the tab title in web
            isHidden: false,
            title: t('setting.windowBarTrackinfo'),
        },
        {
            control: (
                <Switch
                    aria-label="toggle hiding tray"
                    defaultChecked={settings.tray}
                    disabled={!isDesktop()}
                    onChange={(e) => {
                        if (!e) return;
                        localSettings?.set('window_enable_tray', e.currentTarget.checked);
                        if (e.currentTarget.checked) {
                            setSettings({
                                window: {
                                    tray: true,
                                },
                            });
                        } else {
                            localSettings?.set('window_start_minimized', false);
                            localSettings?.set('window_exit_to_tray', false);
                            localSettings?.set('window_minimize_to_tray', false);

                            setSettings({
                                window: {
                                    exitToTray: false,
                                    minimizeToTray: false,
                                    startMinimized: false,
                                    tray: false,
                                },
                            });
                        }
                    }}
                />
            ),
            description: t('setting.trayEnabled', {
                context: 'description',
            }),
            isHidden: !isDesktop(),
            note: t('common.restartRequired'),
            title: t('setting.trayEnabled'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle minimize to tray"
                    defaultChecked={settings.minimizeToTray}
                    disabled={!isDesktop()}
                    onChange={(e) => {
                        if (!e) return;
                        localSettings?.set('window_minimize_to_tray', e.currentTarget.checked);
                        setSettings({
                            window: {
                                minimizeToTray: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.minimizeToTray', {
                context: 'description',
            }),
            isHidden: !isDesktop() || !settings.tray,
            title: t('setting.minimizeToTray'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle exit to tray"
                    defaultChecked={settings.exitToTray}
                    disabled={!isDesktop()}
                    onChange={(e) => {
                        if (!e) return;
                        localSettings?.set('window_exit_to_tray', e.currentTarget.checked);
                        setSettings({
                            window: {
                                exitToTray: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.exitToTray', {
                context: 'description',
            }),
            isHidden: !isDesktop() || !settings.tray,
            title: t('setting.exitToTray'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle start in tray"
                    defaultChecked={settings.startMinimized}
                    disabled={!isDesktop()}
                    onChange={(e) => {
                        if (!e) return;
                        localSettings?.set('window_start_minimized', e.currentTarget.checked);
                        setSettings({
                            window: {
                                startMinimized: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.startMinimized', {
                context: 'description',
            }),
            isHidden: !isDesktop() || !settings.tray,
            title: t('setting.startMinimized'),
        },
        {
            control: (
                <Select
                    aria-label={t('setting.sleepPrevention')}
                    data={[
                        {
                            label: t('setting.sleepPrevention', { context: 'optionOff' }),
                            value: 'off',
                        },
                        {
                            label: t('setting.sleepPrevention', { context: 'optionSystem' }),
                            value: 'system',
                        },
                        {
                            label: t('setting.sleepPrevention', { context: 'optionDisplay' }),
                            value: 'display',
                        },
                    ]}
                    disabled={!isDesktop()}
                    onChange={(value) => {
                        if (!value) return;
                        const preventSystem = value === 'system';
                        const preventDisplay = value === 'display';
                        localSettings?.set('window.preventSleepOnPlayback', preventDisplay);
                        localSettings?.set('window.preventSuspendOnPlayback', preventSystem);
                        setSettings({
                            window: {
                                preventSleepOnPlayback: preventDisplay,
                                preventSuspendOnPlayback: preventSystem,
                            },
                        });
                    }}
                    value={
                        settings.preventSuspendOnPlayback
                            ? 'system'
                            : settings.preventSleepOnPlayback
                              ? 'display'
                              : 'off'
                    }
                />
            ),
            description: t('setting.sleepPrevention', {
                context: 'description',
            }),
            isHidden: !isDesktop(),
            title: t('setting.sleepPrevention'),
        },
    ];

    return <SettingsSection options={windowOptions} title={t('page.setting.application')} />;
});

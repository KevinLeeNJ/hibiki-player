import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { settingOptions } from '../setting-option';

import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useSettingsStoreActions, useWindowSettings } from '/@/renderer/store';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';

const getLocalSettings = () => (isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null);

export const WindowSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useWindowSettings();
    const { setSettings } = useSettingsStoreActions();
    const localSettings = getLocalSettings();

    const option = settingOptions(t);
    const desktop = isDesktop();
    const update = (window: Partial<typeof settings>) => setSettings({ window });

    const trayKeys = {
        exitToTray: 'window_exit_to_tray',
        minimizeToTray: 'window_minimize_to_tray',
        startMinimized: 'window_start_minimized',
    } as const;

    const setTray = (tray: boolean) => {
        localSettings?.set('window_enable_tray', tray);
        if (tray) {
            update({ tray });
            return;
        }
        localSettings?.set(trayKeys.startMinimized, false);
        localSettings?.set(trayKeys.exitToTray, false);
        localSettings?.set(trayKeys.minimizeToTray, false);
        update({ exitToTray: false, minimizeToTray: false, startMinimized: false, tray });
    };

    const trayOption = (key: keyof typeof trayKeys, label: string) =>
        option(
            'setting.' + key,
            <Switch
                aria-label={label}
                defaultChecked={settings[key]}
                disabled={!desktop}
                onChange={(event) => {
                    if (!event) return;
                    const checked = event.currentTarget.checked;
                    localSettings?.set(trayKeys[key], checked);
                    update({ [key]: checked });
                }}
            />,
            { isHidden: !desktop || !settings.tray },
        );

    const setSleepMode = (mode: null | string) => {
        if (!mode) return;
        const preventSleepOnPlayback = mode === 'display';
        const preventSuspendOnPlayback = mode === 'system';
        localSettings?.set('window.preventSleepOnPlayback', preventSleepOnPlayback);
        localSettings?.set('window.preventSuspendOnPlayback', preventSuspendOnPlayback);
        update({ preventSleepOnPlayback, preventSuspendOnPlayback });
    };
    const sleepMode = settings.preventSuspendOnPlayback
        ? 'system'
        : settings.preventSleepOnPlayback
          ? 'display'
          : 'off';

    const windowOptions = [
        option(
            'setting.windowBarTrackinfo',
            <Switch
                aria-label="Toggle track info in Window Bar"
                defaultChecked={settings.windowBarTrackinfo}
                onChange={(event) => {
                    if (event) update({ windowBarTrackinfo: event.currentTarget.checked });
                }}
            />,
        ),
        option(
            'setting.trayEnabled',
            <Switch
                aria-label="toggle hiding tray"
                defaultChecked={settings.tray}
                disabled={!desktop}
                onChange={(event) => {
                    if (event) setTray(event.currentTarget.checked);
                }}
            />,
            { isHidden: !desktop, note: t('common.restartRequired') },
        ),
        trayOption('minimizeToTray', 'Toggle minimize to tray'),
        trayOption('exitToTray', 'Toggle exit to tray'),
        trayOption('startMinimized', 'Toggle start in tray'),
        option(
            'setting.sleepPrevention',
            <Select
                aria-label={t('setting.sleepPrevention')}
                data={[
                    { label: t('setting.sleepPrevention', { context: 'optionOff' }), value: 'off' },
                    {
                        label: t('setting.sleepPrevention', { context: 'optionSystem' }),
                        value: 'system',
                    },
                    {
                        label: t('setting.sleepPrevention', { context: 'optionDisplay' }),
                        value: 'display',
                    },
                ]}
                disabled={!desktop}
                onChange={setSleepMode}
                value={sleepMode}
            />,
            { isHidden: !desktop },
        ),
    ];
    return <SettingsSection options={windowOptions} title={t('page.setting.application')} />;
});

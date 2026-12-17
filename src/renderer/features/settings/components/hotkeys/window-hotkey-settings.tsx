import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useHotkeySettings, usePlaybackSettings, useSettingsStoreActions } from '/@/renderer/store';
import { Switch } from '/@/shared/components/switch/switch';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export const WindowHotkeySettings = memo(() => {
    const { t } = useTranslation();
    const settings = useHotkeySettings();
    const { setSettings } = useSettingsStoreActions();
    const { mediaSession } = usePlaybackSettings();
    const usesNativeMediaSession =
        isDesktop() &&
        Boolean(getDesktopBridge()?.utils.isWindows() || getDesktopBridge()?.utils.isMacOS());

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={settings.globalMediaHotkeys}
                    disabled={!isDesktop()}
                    onChange={async (e) => {
                        const enabled = e.currentTarget.checked;
                        localSettings!.set('global_media_hotkeys', enabled);
                        setSettings({
                            hotkeys: {
                                globalMediaHotkeys: enabled,
                            },
                        });

                        if (enabled && mediaSession) {
                            await localSettings!.setSync('mediaSession', false);
                            setSettings({
                                playback: {
                                    mediaSession: false,
                                },
                            });
                            if (!usesNativeMediaSession) openRestartRequiredToast();
                        }

                        if (enabled) {
                            localSettings!.enableMediaKeys();
                        } else {
                            localSettings!.disableMediaKeys();
                        }
                    }}
                />
            ),
            description: t('setting.globalMediaHotkeys', {
                context: 'description',
            }),
            isHidden: !isDesktop(),
            title: t('setting.globalMediaHotkeys'),
        },
    ];

    return <SettingsSection options={options} title={t('page.setting.windowHotkeys')} />;
});

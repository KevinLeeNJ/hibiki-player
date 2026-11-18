import isElectron from 'is-electron';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { useHotkeySettings, usePlaybackSettings, useSettingsStoreActions } from '/@/renderer/store';
import { Switch } from '/@/shared/components/switch/switch';

const localSettings = isElectron() ? window.api.localSettings : null;
const isWindows = isElectron() && window.api.utils.isWindows();

export const WindowHotkeySettings = memo(() => {
    const { t } = useTranslation();
    const settings = useHotkeySettings();
    const { setSettings } = useSettingsStoreActions();
    const { mediaSession } = usePlaybackSettings();

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={settings.globalMediaHotkeys}
                    disabled={!isElectron()}
                    onChange={(e) => {
                        localSettings!.set('global_media_hotkeys', e.currentTarget.checked);
                        setSettings({
                            hotkeys: {
                                globalMediaHotkeys: e.currentTarget.checked,
                            },
                        });

                        if (e.currentTarget.checked) {
                            localSettings!.enableMediaKeys();
                        } else {
                            localSettings!.disableMediaKeys();
                        }

                        if (e.currentTarget.checked && mediaSession) {
                            localSettings!.set('mediaSession', false);
                            setSettings({
                                playback: {
                                    mediaSession: false,
                                },
                            });
                            if (!isWindows) openRestartRequiredToast();
                        }
                    }}
                />
            ),
            description: t('setting.globalMediaHotkeys', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.globalMediaHotkeys'),
        },
    ];

    return <SettingsSection options={options} />;
});

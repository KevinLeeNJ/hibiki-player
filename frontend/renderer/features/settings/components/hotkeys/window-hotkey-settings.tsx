import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    useHotkeySettings,
    useMediaSessionEnabled,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { Switch } from '/@/shared/components/switch/switch';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export const WindowHotkeySettings = memo(() => {
    const { t } = useTranslation();
    const settings = useHotkeySettings();
    const { setSettings } = useSettingsStoreActions();
    const mediaSession = useMediaSessionEnabled();
    const usesNativeMediaSession = Boolean(
        getDesktopBridge()?.utils.isWindows() || getDesktopBridge()?.utils.isMacOS(),
    );
    const conflictsWithMediaSession = !settings.globalMediaHotkeys && mediaSession;

    const handleGlobalMediaHotkeysChange = async (enabled: boolean) => {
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
    };

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={settings.globalMediaHotkeys}
                    disabled={conflictsWithMediaSession}
                    onChange={(e) => void handleGlobalMediaHotkeysChange(e.currentTarget.checked)}
                />
            ),
            description: conflictsWithMediaSession
                ? t('linkage.conflictsWithMediaSession')
                : t('setting.globalMediaHotkeys', {
                      context: 'description',
                  }),
            title: t('setting.globalMediaHotkeys'),
        },
    ];

    return (
        <SettingsSection
            extra={
                conflictsWithMediaSession ? (
                    <LinkageNotice
                        actionLabel={t('linkage.switchToThis')}
                        message={t('linkage.conflictsWithMediaSession')}
                        onAction={() => void handleGlobalMediaHotkeysChange(true)}
                    />
                ) : undefined
            }
            options={options}
            sectionId="hotkeys-window"
            title={t('page.setting.windowHotkeys')}
        />
    );
});

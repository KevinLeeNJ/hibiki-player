import { useEffect, useRef } from 'react';

import i18n from '/@/i18n/i18n';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import {
    SettingsSyncMapping,
    syncRendererSettingsToMain,
} from '/@/renderer/hooks/sync-settings-to-main';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { logger } from '/@/renderer/utils/logger';
// Synchronizes settings from the renderer store to the main process store on app initialization.
// Runtime-dynamic keys sync silently; only startup-only host keys prompt a restart.
export const useSyncSettingsToMain = () => {
    const hasRunRef = useRef(false);

    useEffect(() => {
        if (hasRunRef.current) {
            return;
        }

        if (!isDesktop() || !getDesktopBridge()?.localSettings) {
            hasRunRef.current = true;
            return;
        }

        // Wait some before checking for differences to ensure the store is hydrated from localStorage
        const timeoutId = setTimeout(() => {
            if (hasRunRef.current) {
                return;
            }

            const settingsFromStore = useSettingsStore.getState();

            const settings = {
                font: settingsFromStore.font,
                general: settingsFromStore.general,
                hotkeys: settingsFromStore.hotkeys,
                lyrics: settingsFromStore.lyrics,
                playback: settingsFromStore.playback,
                window: settingsFromStore.window,
            };

            hasRunRef.current = true;

            const localSettings = getDesktopBridge()!.localSettings;

            const settingsMappings: SettingsSyncMapping[] = [
                {
                    mainStoreKey: 'window_start_minimized',
                    rendererValue: settings.window.startMinimized,
                    requiresRestart: false,
                },
                {
                    mainStoreKey: 'window_exit_to_tray',
                    rendererValue: settings.window.exitToTray,
                    requiresRestart: false,
                },
                {
                    mainStoreKey: 'window_minimize_to_tray',
                    rendererValue: settings.window.minimizeToTray,
                    requiresRestart: false,
                },
                {
                    mainStoreKey: 'disable_auto_updates',
                    rendererValue: settings.window.disableAutoUpdate,
                    requiresRestart: false,
                },
                // For some reason after the application is updated, the release channel from the
                // renderer is always set to the latest channel. This causes an infinite update loop
                // {
                //     mainStoreKey: 'release_channel',
                //     rendererValue: settings.window.releaseChannel,
                //     requiresRestart: false,
                // },
                {
                    mainStoreKey: 'window_enable_tray',
                    rendererValue: settings.window.tray,
                    requiresRestart: true,
                },
                {
                    mainStoreKey: 'password_store',
                    rendererValue: settings.general.passwordStore,
                    requiresRestart: false,
                },
                {
                    mainStoreKey: 'mediaSession',
                    rendererValue: settings.playback.mediaSession,
                    requiresRestart: false,
                },
                {
                    mainStoreKey: 'playbackType',
                    rendererValue: settings.playback.type,
                    requiresRestart: false,
                },
                {
                    mainStoreKey: 'global_media_hotkeys',
                    rendererValue: settings.hotkeys.globalMediaHotkeys,
                    requiresRestart: true,
                },
                {
                    mainStoreKey: 'local_font_path',
                    rendererValue: settings.font.custom,
                    requiresRestart: false,
                },
            ];

            void (async () => {
                const { requiresRestart } = await syncRendererSettingsToMain(
                    localSettings,
                    settingsMappings,
                    (diff) => {
                        logger.warn(
                            'Differences found between renderer and main process settings',
                            diff,
                        );
                    },
                );
                if (requiresRestart) {
                    openRestartRequiredToast(i18n.t('error.settingsSyncError'));
                }
            })();
        }, 5000);

        return () => {
            clearTimeout(timeoutId);
        };
        // Only run once on mount
    }, []);
};

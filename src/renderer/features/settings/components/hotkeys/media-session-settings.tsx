import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { getDesktopBridge, isDesktop as isDesktopRuntime } from '/@/renderer/platform/runtime';
import { usePlaybackSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { Switch } from '/@/shared/components/switch/switch';
import { PlayerType } from '/@/shared/types/types';

const isLinux = isDesktopRuntime() ? getDesktopBridge()!.utils.isLinux() : false;
const isDesktop = isDesktopRuntime();
const localSettings = isDesktop ? (getDesktopBridge()?.localSettings ?? null) : null;

export const MediaSessionSettings = memo(() => {
    const { t } = useTranslation();
    const { mediaSession, type: playbackType } = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const usesNativeMediaSession =
        isDesktop &&
        Boolean(getDesktopBridge()?.utils.isWindows() || getDesktopBridge()?.utils.isMacOS());
    const supportsMediaSession = usesNativeMediaSession
        ? isClientPlayback(playbackType)
        : playbackType === PlayerType.WEB;

    function handleMediaSessionChange(e: boolean) {
        // If media session is enabled, disable global media hotkeys
        if (e) {
            localSettings!.set('global_media_hotkeys', false);
            localSettings!.disableMediaKeys();
            setSettings({
                hotkeys: {
                    globalMediaHotkeys: false,
                },
            });
        }

        localSettings!.set('mediaSession', e);
        setSettings({
            playback: {
                mediaSession: e,
            },
        });

        if (!usesNativeMediaSession) openRestartRequiredToast();
    }

    const mediaSessionOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label="Toggle media Session"
                    checked={mediaSession}
                    disabled={isLinux || !isDesktop || !supportsMediaSession}
                    onChange={(e) => handleMediaSessionChange(e.currentTarget.checked)}
                />
            ),
            description: t('setting.mediaSession', {
                context: 'description',
            }),
            isHidden: isLinux || !isDesktop,
            note: usesNativeMediaSession ? undefined : t('common.restartRequired'),
            title: t('setting.mediaSession'),
        },
    ];

    return <SettingsSection options={mediaSessionOptions} title={t('page.setting.mediaSession')} />;
});

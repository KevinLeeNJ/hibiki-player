import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    useHotkeySettings,
    useMediaSessionEnabled,
    usePlaybackType,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { Switch } from '/@/shared/components/switch/switch';
import { PlayerType } from '/@/shared/types/types';

const isLinux = isDesktop() ? Boolean(getDesktopBridge()?.utils.isLinux()) : false;
const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export const MediaSessionSettings = memo(() => {
    const { t } = useTranslation();
    const mediaSession = useMediaSessionEnabled();
    const playbackType = usePlaybackType();
    const { globalMediaHotkeys } = useHotkeySettings();
    const { setSettings } = useSettingsStoreActions();
    const usesNativeMediaSession = Boolean(
        getDesktopBridge()?.utils.isWindows() || getDesktopBridge()?.utils.isMacOS(),
    );
    const supportsMediaSession = isClientPlayback(playbackType);
    const isCasting = playbackType === PlayerType.DLNA;
    const conflictsWithHotkeys = !mediaSession && globalMediaHotkeys;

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
                    disabled={isLinux || !supportsMediaSession || conflictsWithHotkeys}
                    onChange={(e) => handleMediaSessionChange(e.currentTarget.checked)}
                />
            ),
            description: isCasting
                ? t('linkage.dlnaMediaSessionUnavailable')
                : conflictsWithHotkeys
                  ? t('linkage.conflictsWithGlobalHotkeys')
                  : t('setting.mediaSession', {
                        context: 'description',
                    }),
            isHidden: isLinux,
            note: usesNativeMediaSession ? undefined : t('common.restartRequired'),
            title: t('setting.mediaSession'),
        },
    ];

    const notice = isCasting ? (
        <LinkageNotice
            actionLabel={t('linkage.stopDlnaCast')}
            message={t('linkage.dlnaMediaSessionUnavailable')}
            onAction={() => void stopDlnaCast()}
        />
    ) : conflictsWithHotkeys ? (
        <LinkageNotice
            actionLabel={t('linkage.switchToThis')}
            message={t('linkage.conflictsWithGlobalHotkeys')}
            onAction={() => handleMediaSessionChange(true)}
        />
    ) : undefined;

    return (
        <SettingsSection
            extra={notice}
            options={mediaSessionOptions}
            sectionId="hotkeys-media-session"
            title={t('page.setting.mediaSession')}
        />
    );
});

import { BrowserWindow, globalShortcut, systemPreferences } from 'electron';

import { store } from '../settings';

import { isLinux, isMacOS, isWindows } from '/@/main/env';
import { PlayerType } from '/@/shared/types/types';

let nativeSessionActive = false;

export const enableMediaKeys = (window: BrowserWindow | null, nativeFallback = false) => {
    if (nativeSessionActive) return;
    const enableMediaSession = store.get('mediaSession', false) as boolean;
    const playbackType = store.get('playbackType', PlayerType.WEB) as PlayerType;
    const usesNativeMediaSession =
        (isWindows() || isMacOS()) &&
        enableMediaSession &&
        (playbackType === PlayerType.LOCAL || playbackType === PlayerType.WEB);

    if (!nativeFallback && usesNativeMediaSession) return;

    if (isMacOS()) {
        const shouldPrompt = store.get('should_prompt_accessibility', true) as boolean;
        const shownWarning = store.get('shown_accessibility_warning', false) as boolean;
        const trusted = systemPreferences.isTrustedAccessibilityClient(shouldPrompt);

        if (shouldPrompt) {
            store.set('should_prompt_accessibility', false);
        }

        if (!trusted && !shownWarning) {
            window?.webContents.send('toast-from-main', {
                message:
                    'Hibiki is not a trusted accessibility client. Media keys will not work until this setting is changed',
                type: 'warning',
            });
            store.set('shown_accessibility_warning', true);
        }
    }

    if (nativeFallback || !enableMediaSession || isLinux() || playbackType !== PlayerType.WEB) {
        globalShortcut.register('MediaStop', () => {
            window?.webContents.send('renderer-player-stop');
        });

        globalShortcut.register('MediaPlayPause', () => {
            window?.webContents.send('renderer-player-play-pause');
        });

        globalShortcut.register('MediaNextTrack', () => {
            window?.webContents.send('renderer-player-next');
        });

        globalShortcut.register('MediaPreviousTrack', () => {
            window?.webContents.send('renderer-player-previous');
        });
    }
};

export const disableMediaKeys = () => {
    globalShortcut.unregister('MediaStop');
    globalShortcut.unregister('MediaPlayPause');
    globalShortcut.unregister('MediaNextTrack');
    globalShortcut.unregister('MediaPreviousTrack');
};

export function setNativeMediaKeysActive(
    window: BrowserWindow | null,
    active: boolean,
    fallback = false,
): void {
    if (!isWindows() && !isMacOS()) return;
    const changed = active !== nativeSessionActive;
    nativeSessionActive = active;
    if (active) {
        if (changed) disableMediaKeys();
    } else if (
        (changed || fallback) &&
        window &&
        !window.isDestroyed() &&
        Boolean(store.get('global_media_hotkeys', true))
    ) {
        enableMediaKeys(window, fallback);
    }
}

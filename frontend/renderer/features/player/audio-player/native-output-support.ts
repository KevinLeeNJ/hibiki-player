import type { SettingsState } from '/@/renderer/store/settings.store';

import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { isClientPlayback } from '/@/shared/backend/playback-target';

export function isDefaultAudioDevice(deviceId?: null | string): boolean {
    return !deviceId || deviceId === 'default' || deviceId === 'auto';
}

export function isExclusiveOutputActive(playback: SettingsState['playback']): boolean {
    return isClientPlayback(playback.type) && isExclusiveOutputEnabled(playback);
}

export function isExclusiveOutputAvailableForDevice(deviceId?: null | string): boolean {
    if (!isExclusiveOutputSupported()) {
        return false;
    }
    if (isMacOSPlatform() && isDefaultAudioDevice(deviceId)) {
        return false;
    }
    return true;
}

export function isExclusiveOutputEnabled(playback: SettingsState['playback']): boolean {
    return (
        playback.mpvProperties.audioExclusiveMode === 'yes' &&
        isExclusiveOutputAvailableForDevice(playback.nativeAudioDeviceId)
    );
}

export function isExclusiveOutputSupported(): boolean {
    if (typeof window === 'undefined') {
        return (
            typeof process !== 'undefined' &&
            (process.platform === 'win32' || process.platform === 'darwin')
        );
    }
    return Boolean(
        getDesktopBridge()?.utils?.isWindows?.() || getDesktopBridge()?.utils?.isMacOS?.(),
    );
}

export function isMacOSPlatform(): boolean {
    if (typeof window === 'undefined') {
        return typeof process !== 'undefined' && process.platform === 'darwin';
    }
    return Boolean(getDesktopBridge()?.utils?.isMacOS?.());
}

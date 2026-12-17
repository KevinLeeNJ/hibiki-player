import { getDesktopBridge } from '/@/renderer/platform/runtime';
export function isDefaultAudioDevice(deviceId?: null | string): boolean {
    return !deviceId || deviceId === 'default' || deviceId === 'auto';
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

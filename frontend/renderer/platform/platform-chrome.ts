import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Platform } from '/@/shared/types/types';

export type DesktopPlatformName = 'linux' | 'macos' | 'web' | 'windows';
export type WebviewEngineName = 'browser' | 'chromium' | 'webkit';

export function applyPlatformDocumentAttributes(
    doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
    const root = doc?.documentElement;
    if (!root) {
        return;
    }
    root.dataset.platform = getPlatformName();
    root.dataset.webviewEngine = getWebviewEngine();
}

/**
 * Single source of truth for OS-native window chrome.
 * Always evaluated dynamically so module-import order never freezes stale state.
 */
export function getNativeWindowBarStyle(): Platform {
    if (!isDesktop()) {
        return Platform.WEB;
    }

    const utils = getDesktopBridge()?.utils;
    if (utils?.isWindows()) {
        return Platform.WINDOWS;
    }
    if (utils?.isMacOS()) {
        return Platform.MACOS;
    }
    if (utils?.isLinux()) {
        return Platform.LINUX;
    }

    return Platform.WEB;
}

export function getPlatformName(): DesktopPlatformName {
    switch (getNativeWindowBarStyle()) {
        case Platform.LINUX:
            return 'linux';
        case Platform.MACOS:
            return 'macos';
        case Platform.WINDOWS:
            return 'windows';
        default:
            return 'web';
    }
}

export function getWebviewEngine(): WebviewEngineName {
    const platform = getPlatformName();
    if (platform === 'macos' || platform === 'linux') {
        return 'webkit';
    }
    if (platform === 'windows') {
        return 'chromium';
    }
    return 'browser';
}

export function usesCustomWindowControls(): boolean {
    return getNativeWindowBarStyle() === Platform.WINDOWS;
}

export function usesNativeTrafficLights(): boolean {
    return getNativeWindowBarStyle() === Platform.MACOS;
}

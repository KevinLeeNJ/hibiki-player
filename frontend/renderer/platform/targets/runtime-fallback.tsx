import type { DesktopPlatformName, PlatformWindowBarProps, WebviewEngineName } from './types';

import { PlatformWindowBar as MacOsWindowBar } from './macos/window-bar';
import { PlatformWindowBar as WindowsWindowBar } from './windows/window-bar';
import { PlatformWindowControls as WindowsWindowControls } from './windows/window-controls';

import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Platform } from '/@/shared/types/types';

/**
 * Runtime-dispatched target used only by TypeScript checking and Vitest so unit tests
 * can exercise all OS targets within one process. Production Vite builds alias
 * `/@/platform-target` directly to `targets/<macos|windows|linux|web>/index.ts`.
 */
export function getNativeWindowBarStyle(): Platform {
    if (!isDesktop()) {
        return Platform.WEB;
    }
    const utils = getDesktopBridge()?.utils;
    if (utils?.isWindows()) return Platform.WINDOWS;
    if (utils?.isMacOS()) return Platform.MACOS;
    if (utils?.isLinux()) return Platform.LINUX;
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
    if (platform === 'macos' || platform === 'linux') return 'webkit';
    if (platform === 'windows') return 'chromium';
    return 'browser';
}

export function PlatformWindowBar(props: PlatformWindowBarProps) {
    const style = getNativeWindowBarStyle();
    if (style === Platform.WINDOWS) {
        return <WindowsWindowBar {...props} />;
    }
    if (style === Platform.MACOS) {
        return <MacOsWindowBar {...props} />;
    }
    return null;
}

export function PlatformWindowControls() {
    if (getNativeWindowBarStyle() === Platform.WINDOWS) {
        return <WindowsWindowControls />;
    }
    return null;
}

export function usesCustomWindowControls(): boolean {
    return getNativeWindowBarStyle() === Platform.WINDOWS;
}

export function usesNativeTrafficLights(): boolean {
    return getNativeWindowBarStyle() === Platform.MACOS;
}

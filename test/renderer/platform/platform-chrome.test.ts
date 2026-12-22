import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    applyPlatformDocumentAttributes,
    getNativeWindowBarStyle,
    getPlatformName,
    getWebviewEngine,
    usesCustomWindowControls,
    usesNativeTrafficLights,
} from '/@/renderer/platform/platform-chrome';
import * as runtime from '/@/renderer/platform/runtime';
import { Platform } from '/@/shared/types/types';

function mockPlatformBridge(flags: { isLinux?: boolean; isMacOS?: boolean; isWindows?: boolean }) {
    vi.spyOn(runtime, 'isDesktop').mockReturnValue(true);
    vi.spyOn(runtime, 'getDesktopBridge').mockReturnValue({
        utils: {
            isLinux: () => Boolean(flags.isLinux),
            isMacOS: () => Boolean(flags.isMacOS),
            isWindows: () => Boolean(flags.isWindows),
        },
    } as ReturnType<typeof runtime.getDesktopBridge>);
}

describe('platform-chrome', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('resolves macOS native traffic lights and WebKit engine', () => {
        mockPlatformBridge({ isMacOS: true });
        const mockDoc = { documentElement: { dataset: {} as DOMStringMap } } as Document;

        expect(getNativeWindowBarStyle()).toBe(Platform.MACOS);
        expect(usesNativeTrafficLights()).toBe(true);
        expect(usesCustomWindowControls()).toBe(false);
        expect(getPlatformName()).toBe('macos');
        expect(getWebviewEngine()).toBe('webkit');

        applyPlatformDocumentAttributes(mockDoc);
        expect(mockDoc.documentElement.dataset.platform).toBe('macos');
        expect(mockDoc.documentElement.dataset.webviewEngine).toBe('webkit');
    });

    it('resolves Windows custom controls and Chromium engine', () => {
        mockPlatformBridge({ isWindows: true });
        const mockDoc = { documentElement: { dataset: {} as DOMStringMap } } as Document;

        expect(getNativeWindowBarStyle()).toBe(Platform.WINDOWS);
        expect(usesNativeTrafficLights()).toBe(false);
        expect(usesCustomWindowControls()).toBe(true);
        expect(getPlatformName()).toBe('windows');
        expect(getWebviewEngine()).toBe('chromium');

        applyPlatformDocumentAttributes(mockDoc);
        expect(mockDoc.documentElement.dataset.platform).toBe('windows');
        expect(mockDoc.documentElement.dataset.webviewEngine).toBe('chromium');
    });

    it('resolves Linux native frame without custom controls', () => {
        mockPlatformBridge({ isLinux: true });

        expect(getNativeWindowBarStyle()).toBe(Platform.LINUX);
        expect(usesNativeTrafficLights()).toBe(false);
        expect(usesCustomWindowControls()).toBe(false);
        expect(getPlatformName()).toBe('linux');
        expect(getWebviewEngine()).toBe('webkit');
    });

    it('falls back to web chrome outside desktop runtime', () => {
        vi.spyOn(runtime, 'isDesktop').mockReturnValue(false);
        vi.spyOn(runtime, 'getDesktopBridge').mockReturnValue(null);

        expect(getNativeWindowBarStyle()).toBe(Platform.WEB);
        expect(usesNativeTrafficLights()).toBe(false);
        expect(usesCustomWindowControls()).toBe(false);
        expect(getPlatformName()).toBe('web');
        expect(getWebviewEngine()).toBe('browser');
    });
});

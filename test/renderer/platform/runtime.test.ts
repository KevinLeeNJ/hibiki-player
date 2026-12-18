// @vitest-environment jsdom
import type { DesktopBridge } from '/@/shared/desktop-bridge';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    getDesktopBridge,
    getDesktopHost,
    initDesktopBridge,
    isDesktop,
    resetDesktopBridge,
} from '/@/renderer/platform/runtime';

function createInjectedBridgeMock(): DesktopBridge {
    return {
        localSettings: {
            env: {
                LEGACY_AUTHENTICATION: false,
                REMOTE_URL: '',
                SERVER_LOCK: false,
                SERVER_NAME: 'TestServer',
                SERVER_TYPE: 'subsonic',
                SERVER_URL: 'http://127.0.0.1:4533',
                START_MAXIMIZED: true,
            },
        },
        runtimeInfo: {
            disableAutoUpdates: true,
            env: {
                LEGACY_AUTHENTICATION: false,
                REMOTE_URL: '',
                SERVER_LOCK: false,
                SERVER_NAME: 'TestServer',
                SERVER_TYPE: 'subsonic',
                SERVER_URL: 'http://127.0.0.1:4533',
                START_MAXIMIZED: true,
            },
            host: 'tauri',
            isLinux: false,
            isMacOS: false,
            isWindows: true,
            platform: 'win32',
            separator: '\\',
        },
        utils: {
            isLinux: () => false,
            isMacOS: () => false,
            isWindows: () => true,
            separator: '\\',
        },
    } as unknown as DesktopBridge;
}

describe('renderer platform runtime', () => {
    afterEach(() => {
        resetDesktopBridge();
        delete (window as unknown as { api?: unknown }).api;
        vi.restoreAllMocks();
    });

    it('reuses a pre-injected DesktopBridge (including read-only window.api) idempotently', async () => {
        const mockBridge = createInjectedBridgeMock();
        Object.defineProperty(window, 'api', {
            configurable: true,
            value: mockBridge,
            writable: false,
        });

        const bridge = await initDesktopBridge();
        expect(bridge).toBe(mockBridge);
        expect(isDesktop()).toBe(true);
        expect(getDesktopHost()).toBe('tauri');
        expect(getDesktopBridge()).toBe(mockBridge);
        expect(bridge?.localSettings.env.START_MAXIMIZED).toBe(true);
        expect(bridge?.utils.isWindows()).toBe(true);
        expect(bridge?.utils.separator).toBe('\\');

        const second = await initDesktopBridge();
        expect(second).toBe(bridge);
    });

    it('returns null in web runtime when no desktop host is present', async () => {
        const bridge = await initDesktopBridge();
        expect(bridge).toBeNull();
        expect(isDesktop()).toBe(false);
        expect(getDesktopHost()).toBe('web');
        expect(getDesktopBridge()).toBeNull();
    });
});

// @vitest-environment jsdom
import type { RawPreloadBridge } from '/@/shared/desktop-bridge';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    getDesktopBridge,
    getDesktopHost,
    initDesktopBridge,
    isDesktop,
    resetDesktopBridge,
} from '/@/renderer/platform/runtime';

function createRawPreloadMock(maximizedValue: boolean | undefined = true): RawPreloadBridge {
    return {
        autodiscover: { discover: vi.fn() },
        browser: {
            clearCache: vi.fn(),
            devtools: vi.fn(),
            exit: vi.fn(),
            maximize: vi.fn(),
            minimize: vi.fn(),
            quit: vi.fn(),
            unmaximize: vi.fn(),
        },
        customThemes: {
            get: vi.fn(),
            onUpdate: vi.fn(() => () => {}),
            openFolder: vi.fn(),
            reload: vi.fn(),
        },
        discordRpc: {
            clearActivity: vi.fn(),
            initialize: vi.fn(),
            isConnected: vi.fn(),
            quit: vi.fn(),
            setActivity: vi.fn(),
        },
        dlnaPlayer: {} as RawPreloadBridge['dlnaPlayer'],
        dlnaPlayerListener: {} as RawPreloadBridge['dlnaPlayerListener'],
        getPathForFile: vi.fn((file: File) => `C:\\music\\${file.name}`),
        hostBridge: {} as RawPreloadBridge['hostBridge'],
        ipc: {
            removeAllListeners: vi.fn(),
            removeListener: vi.fn(),
            send: vi.fn(),
        },
        localSettings: {
            disableMediaKeys: vi.fn(),
            enableMediaKeys: vi.fn(),
            env: {
                LEGACY_AUTHENTICATION: false,
                REMOTE_URL: '',
                SERVER_LOCK: false,
                SERVER_NAME: 'TestServer',
                SERVER_TYPE: 'subsonic',
                SERVER_URL: 'http://127.0.0.1:4533',
                START_MAXIMIZED: undefined,
            },
            fontError: vi.fn(),
            get: vi.fn(async (key: string) => (key === 'maximized' ? maximizedValue : undefined)),
            openFileSelector: vi.fn(),
            passwordGet: vi.fn(),
            passwordRemove: vi.fn(),
            passwordSet: vi.fn(),
            restart: vi.fn(),
            set: vi.fn(),
            setSync: vi.fn(),
            setZoomFactor: vi.fn(),
            themeSet: vi.fn(),
        },
        mpris: {} as RawPreloadBridge['mpris'],
        mpvPlayer: {} as RawPreloadBridge['mpvPlayer'],
        mpvPlayerListener: {} as RawPreloadBridge['mpvPlayerListener'],
        remote: {} as RawPreloadBridge['remote'],
        utils: {
            disableAutoUpdates: () => true,
            isLinux: () => false,
            isMacOS: () => false,
            isWindows: () => true,
            separator: '\\',
        } as RawPreloadBridge['utils'],
        visualizer: { setLocalSurfaceVisible: vi.fn() },
    };
}

describe('renderer platform runtime', () => {
    afterEach(() => {
        resetDesktopBridge();
        delete (window as unknown as { api?: unknown }).api;
        vi.restoreAllMocks();
    });

    it('hydrates BootstrapRuntimeInfo including START_MAXIMIZED and handles read-only window.api', async () => {
        const raw = createRawPreloadMock(true);
        Object.defineProperty(window, 'api', {
            configurable: true,
            value: raw,
            writable: false,
        });

        const bridge = await initDesktopBridge();
        expect(bridge).not.toBeNull();
        expect(isDesktop()).toBe(true);
        expect(getDesktopHost()).toBe('electron');
        expect(getDesktopBridge()).toBe(bridge);

        expect(bridge?.runtimeInfo).toEqual({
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
            host: 'electron',
            isLinux: false,
            isMacOS: false,
            isWindows: true,
            platform: 'win32',
            separator: '\\',
        });
        expect(bridge?.localSettings.env.START_MAXIMIZED).toBe(true);
        expect(bridge?.utils.isWindows()).toBe(true);
        expect(bridge?.utils.separator).toBe('\\');

        // Idempotent re-initialization returns same bridge instance
        const second = await initDesktopBridge();
        expect(second).toBe(bridge);
    });

    it('provides fileDrop abstraction and resolves dropped file paths', async () => {
        const raw = createRawPreloadMock(false);
        (window as unknown as { api: unknown }).api = raw;

        const bridge = await initDesktopBridge();
        expect(bridge).not.toBeNull();

        const sampleFile = new File(['abc'], 'track.flac');
        expect(bridge?.fileDrop.getPathForFile(sampleFile)).toBe('C:\\music\\track.flac');

        const events: Array<{ paths: string[]; type: string }> = [];
        const unsubscribe = bridge!.fileDrop.onFileDrop((ev) => events.push(ev));

        const dropEvent = new Event('drop') as DragEvent;
        Object.defineProperty(dropEvent, 'dataTransfer', {
            value: { files: [sampleFile] },
        });
        window.dispatchEvent(dropEvent);

        expect(events).toHaveLength(1);
        expect(events[0].type).toBe('drop');
        expect(events[0].paths).toEqual(['C:\\music\\track.flac']);

        unsubscribe();
        window.dispatchEvent(dropEvent);
        expect(events).toHaveLength(1);
    });

    it('returns null in web runtime when no desktop host is present', async () => {
        const bridge = await initDesktopBridge();
        expect(bridge).toBeNull();
        expect(isDesktop()).toBe(false);
        expect(getDesktopHost()).toBe('web');
        expect(getDesktopBridge()).toBeNull();
    });
});

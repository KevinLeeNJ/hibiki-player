import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    globalShortcut: {
        register: vi.fn(),
        unregister: vi.fn(),
    },
    storeGet: vi.fn(),
    storeSet: vi.fn(),
}));

vi.mock('electron', () => ({
    BrowserWindow: class {},
    globalShortcut: mocks.globalShortcut,
    systemPreferences: { isTrustedAccessibilityClient: () => true },
}));

vi.mock('/@/main/features/core/settings', () => ({
    store: {
        get: mocks.storeGet,
        set: mocks.storeSet,
    },
}));

vi.mock('/@/main/env', () => ({
    isLinux: () => false,
    isMacOS: () => false,
    isWindows: () => true,
}));

import { setNativeMediaKeysActive } from '/@/main/features/core/player/media-keys';

describe('media-keys', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('does not register global media keys when deactivating native session if global_media_hotkeys is false even when focused', () => {
        mocks.storeGet.mockImplementation((key: string, defaultValue?: unknown) => {
            if (key === 'global_media_hotkeys') return false;
            return defaultValue;
        });

        const fakeWindow = {
            isDestroyed: () => false,
            isFocused: () => true,
            webContents: { send: vi.fn() },
        } as unknown as Electron.BrowserWindow;

        setNativeMediaKeysActive(fakeWindow, true);
        setNativeMediaKeysActive(fakeWindow, false);

        expect(mocks.globalShortcut.register).not.toHaveBeenCalled();
    });
});

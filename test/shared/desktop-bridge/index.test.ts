import { afterEach, describe, expect, it, vi } from 'vitest';

import { detectDesktopHost, isDesktopRuntime } from '/@/shared/desktop-bridge/index';

describe('desktop-bridge host detection', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('returns web when neither Electron nor Tauri globals exist', () => {
        vi.stubGlobal('window', {});
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/132.0.0.0' });

        expect(detectDesktopHost()).toBe('web');
        expect(isDesktopRuntime()).toBe(false);
    });

    it('detects Electron when window.api is present', () => {
        vi.stubGlobal('window', { api: {} });

        expect(detectDesktopHost()).toBe('electron');
        expect(isDesktopRuntime()).toBe(true);
    });

    it('detects Tauri when __TAURI_INTERNALS__ is present', () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });

        expect(detectDesktopHost()).toBe('tauri');
        expect(isDesktopRuntime()).toBe(true);
    });
});

import { afterEach, describe, expect, it, vi } from 'vitest';

import { detectDesktopHost, isDesktopRuntime } from '/@/shared/desktop-bridge/index';

describe('desktop-bridge host detection', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('returns null when no Tauri or injected bridge global exists', () => {
        vi.stubGlobal('window', {});
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/132.0.0.0' });

        expect(detectDesktopHost()).toBeNull();
        expect(isDesktopRuntime()).toBe(false);
    });

    it('detects Tauri when an injected window.api bridge is present', () => {
        vi.stubGlobal('window', { api: {} });

        expect(detectDesktopHost()).toBe('tauri');
        expect(isDesktopRuntime()).toBe(true);
    });

    it('detects Tauri when __TAURI_INTERNALS__ is present', () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });

        expect(detectDesktopHost()).toBe('tauri');
        expect(isDesktopRuntime()).toBe(true);
    });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTauriDesktopBridge } from '/@/renderer/platform/tauri-bridge';
import { TauriEventHub } from '/@/renderer/platform/tauri-bridge-events';

describe('TauriEventHub.dispatch and webview wake bridge', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    });

    it('dispatches payloads to all listeners and isolates errors', () => {
        const listenFn = vi.fn().mockResolvedValue(() => {});
        const hub = new TauriEventHub(listenFn);
        const good = vi.fn();

        hub.on('renderer-player-next', () => {
            throw new Error('boom');
        });
        hub.on('renderer-player-next', good);

        hub.dispatch('renderer-player-next', { seq: 1 });
        expect(good).toHaveBeenCalledTimes(1);
        expect(good).toHaveBeenCalledWith({ seq: 1 });
    });

    it('drains and replays queued events on webview://resumed', async () => {
        const handlers = new Map<string, (event: { payload: unknown }) => void>();
        const listenFn = vi.fn().mockImplementation(async (channel: string, cb: any) => {
            handlers.set(channel, cb);
            return () => {
                handlers.delete(channel);
            };
        });
        const invokeFn = vi.fn().mockImplementation(async (cmd: string) => {
            if (cmd === 'bootstrap_runtime') {
                return {
                    disableAutoUpdates: true,
                    env: {},
                    host: 'tauri',
                    ignoreCors: false,
                    ignoreSsl: false,
                    isLinux: false,
                    isMacOS: false,
                    isWindows: true,
                    platform: 'win32',
                    separator: '\\',
                };
            }
            if (cmd === 'drain_wake_events') {
                return [['renderer-player-next', { fromWake: true }]];
            }
            return undefined;
        });

        const bridge = await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn,
            listenFn,
            subscribeDragDrop: async () => () => {},
        });

        const nextSpy = vi.fn();
        bridge.playerListener.rendererNext(nextSpy);

        handlers.get('webview://resumed')?.({ payload: { visible: true } });
        await Promise.resolve();
        await Promise.resolve();

        expect(invokeFn).toHaveBeenCalledWith('drain_wake_events');
        expect(nextSpy).toHaveBeenCalledWith({ fromWake: true });
    });

    it('invokes main_paint_ready after double rAF when visibility becomes visible', async () => {
        const rafCallbacks: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
        });

        const invokeFn = vi.fn().mockImplementation(async (cmd: string) => {
            if (cmd === 'bootstrap_runtime') {
                return {
                    disableAutoUpdates: true,
                    env: {},
                    host: 'tauri',
                    ignoreCors: false,
                    ignoreSsl: false,
                    isLinux: false,
                    isMacOS: false,
                    isWindows: true,
                    platform: 'win32',
                    separator: '\\',
                };
            }
            return undefined;
        });

        await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn,
            listenFn: vi.fn().mockResolvedValue(() => {}),
            subscribeDragDrop: async () => () => {},
        });

        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));

        expect(invokeFn).not.toHaveBeenCalledWith('main_paint_ready');
        expect(rafCallbacks).toHaveLength(1);
        rafCallbacks.shift()!(16);
        expect(invokeFn).not.toHaveBeenCalledWith('main_paint_ready');
        expect(rafCallbacks).toHaveLength(1);
        rafCallbacks.shift()!(32);
        expect(invokeFn).toHaveBeenCalledWith('main_paint_ready');
    });
});

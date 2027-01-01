// @vitest-environment jsdom
import type { Event, EventCallback } from '@tauri-apps/api/event';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { detectInitialLanguage, resolveSupportedLanguage } from '/@/i18n/i18n';
import {
    createTauriDesktopBridge,
    type TauriBootstrapResponse,
} from '/@/renderer/platform/tauri-bridge';
import {
    allowTransientServerOrigin,
    clearTransientServerOriginsForTest,
    createTauriIgnoreSslAdapter,
    type TauriInvokeFn,
} from '/@/renderer/platform/tauri-http-proxy';
import { type FileDropEvent } from '/@/shared/desktop-bridge';
import { PlayerStatus } from '/@/shared/types/types';
import { buildLocalCoverCacheUrl, buildLocalFontUrl } from '/@/shared/utils/cover-cache-url';

const BOOTSTRAP_FIXTURE: TauriBootstrapResponse = {
    disableAutoUpdates: true,
    env: {
        LEGACY_AUTHENTICATION: false,
        REMOTE_URL: '',
        SERVER_LOCK: false,
        SERVER_NAME: '',
        SERVER_TYPE: null,
        SERVER_URL: 'http://',
        START_MAXIMIZED: false,
    },
    host: 'tauri',
    ignoreCors: false,
    ignoreSsl: false,
    isLinux: false,
    isMacOS: false,
    isWindows: true,
    locale: 'zh-CN',
    platform: 'win32',
    separator: '\\',
};

describe('TauriDesktopBridge', () => {
    const originalMessageChannel = globalThis.MessageChannel;

    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        globalThis.MessageChannel = originalMessageChannel;
        vi.restoreAllMocks();
    });

    it('shares native data and acknowledgement handling without changing request payloads', async () => {
        const invokeFn = vi.fn(async (cmd: string, args?: { method: string }) => {
            if (cmd === 'bootstrap_runtime') return BOOTSTRAP_FIXTURE;
            if (args?.method === 'streamingBiliPages') return { data: { pages: [{ cid: 3 }] } };
            if (args?.method === 'serverCacheGet') return { data: null };
            if (args?.method === 'localLibraryQuery') return { data: ['album'] };
            if (args?.method === 'waveformPut') throw new Error('store closed');
            return { method: args?.method };
        });
        const { hostBridge: host } = await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn: invokeFn as unknown as TauriInvokeFn,
            listenFn: async () => () => {},
            subscribeDragDrop: async () => () => {},
        });
        await expect(host.streaming!.biliPages('track')).resolves.toEqual([{ cid: 3 }]);
        await expect(host.serverCache!.get('server', 'key')).resolves.toBeNull();
        expect(invokeFn).toHaveBeenLastCalledWith('backend_request', {
            method: 'serverCacheGet',
            params: { allowStale: false, cacheKey: 'key', serverId: 'server' },
        });
        await expect(
            host.localLibrary!.query('library', 'list', { action: 'overridden', offset: 0 }),
        ).resolves.toEqual(['album']);
        expect(invokeFn).toHaveBeenLastCalledWith('backend_request', {
            method: 'localLibraryQuery',
            params: { action: 'list', libraryId: 'library', offset: 0 },
        });
        await expect(host.waveform.clear!()).resolves.toBeUndefined();
        expect(invokeFn).toHaveBeenLastCalledWith('backend_request', { method: 'waveformClear' });
        await expect(host.waveform.put('song', [])).rejects.toThrow('store closed');
    });

    it('wraps raw string backend_request rejections into Error instances', async () => {
        const invokeFn = vi.fn(async (cmd: string) => {
            if (cmd === 'bootstrap_runtime') return BOOTSTRAP_FIXTURE;
            throw 'NetEase track requires login or VIP';
        });
        const { hostBridge: host } = await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn: invokeFn as unknown as TauriInvokeFn,
            listenFn: async () => () => {},
            subscribeDragDrop: async () => () => {},
        });

        await expect(host.streaming!.resolveUrl({ id: '123', platform: 'wy' })).rejects.toSatisfy(
            (err: unknown) =>
                err instanceof Error && err.message === 'NetEase track requires login or VIP',
        );
    });

    it('pre-hydrates runtime info and routes playerListener + ipc events', async () => {
        const handlers = new Map<string, EventCallback<unknown>>();
        const unlistenSpies = new Map<string, ReturnType<typeof vi.fn>>();

        const invokeFn = vi.fn(async (cmd: string) => {
            if (cmd === 'bootstrap_runtime') return BOOTSTRAP_FIXTURE;
            if (cmd === 'backend_request') return { method: 'ok' };
            return undefined;
        });

        const listenFn = vi.fn(async (event: string, cb: EventCallback<unknown>) => {
            handlers.set(event, cb);
            const unlisten = vi.fn();
            unlistenSpies.set(event, unlisten);
            return unlisten;
        });

        const bridge = await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn: invokeFn as unknown as TauriInvokeFn,
            listenFn: listenFn as any,
            subscribeDragDrop: async () => () => {},
        });

        expect(bridge.runtimeInfo.host).toBe('tauri');
        expect(bridge.runtimeInfo.locale).toBe('zh-CN');
        expect(resolveSupportedLanguage(['zh-Hans-CN'])).toBe('zh-Hans');
        expect(resolveSupportedLanguage(['zh_CN'])).toBe('zh-Hans');
        expect(resolveSupportedLanguage(['en-US', 'zh-CN'])).toBe('en');
        expect(detectInitialLanguage(bridge.runtimeInfo.locale)).toBe('zh-Hans');
        expect(bridge.utils.isWindows()).toBe(true);
        expect(bridge.utils.separator).toBe('\\');
        expect(bridge.localSettings.env.START_MAXIMIZED).toBe(false);
        expect(typeof bridge.localSettings.openFolderSelector).toBe('function');
        expect(typeof bridge.hostBridge.localLibrary?.query).toBe('function');
        expect(typeof bridge.hostBridge.coverCache?.get).toBe('function');
        expect(typeof bridge.hostBridge.coverCache?.getStats).toBe('function');
        expect(typeof bridge.hostBridge.coverCache?.setMaxSize).toBe('function');
        expect(typeof bridge.hostBridge.serverCache?.syncWatermark).toBe('function');
        expect(typeof bridge.hostBridge.serverCache?.get).toBe('function');
        expect(typeof bridge.hostBridge.serverCache?.put).toBe('function');
        expect(typeof bridge.hostBridge.serverCache?.clear).toBe('function');
        expect(typeof bridge.hostBridge.serverCache?.purgeServer).toBe('function');
        expect(typeof bridge.hostBridge.serverCache?.reconcileEntities).toBe('function');
        expect(typeof bridge.hostBridge.waveform?.clear).toBe('function');
        expect(typeof bridge.hostBridge.metadata?.enrich).toBe('function');
        expect(typeof bridge.hostBridge.metadata?.clearCache).toBe('function');
        expect(typeof bridge.hostBridge.streaming?.search).toBe('function');
        expect(typeof bridge.hostBridge.streaming?.biliPages).toBe('function');

        const playPauseSpy = vi.fn();
        bridge.playerListener.rendererPlayPause(playPauseSpy);
        handlers.get('renderer-player-play-pause')?.({
            event: 'renderer-player-play-pause',
            id: 1,
            payload: undefined,
        } as Event<unknown>);
        expect(playPauseSpy).toHaveBeenCalledTimes(1);

        bridge.ipc.removeAllListeners('renderer-player-play-pause');
        await Promise.resolve();
        expect(unlistenSpies.get('renderer-player-play-pause')).toHaveBeenCalledTimes(1);

        bridge.ipc.send('update-playback', PlayerStatus.PLAYING);
        expect(invokeFn).toHaveBeenCalledWith('backend_request', {
            method: 'mprisUpdate',
            params: { playbackStatus: 'Playing' },
        });
    });

    it('tracks drag-dropped file paths for getPathForFile', async () => {
        let dropHandler: ((ev: FileDropEvent) => void) | null = null;
        const bridge = await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn: vi.fn(async (cmd: string) =>
                cmd === 'bootstrap_runtime' ? BOOTSTRAP_FIXTURE : undefined,
            ) as unknown as TauriInvokeFn,
            listenFn: vi.fn(async () => () => {}) as any,
            subscribeDragDrop: async (handler) => {
                dropHandler = handler;
                return () => {};
            },
        });

        const droppedEvents: FileDropEvent[] = [];
        const unsub = bridge.fileDrop.onFileDrop((ev) => droppedEvents.push(ev));

        dropHandler!({ paths: ['C:\\Music\\track.flac'], type: 'drop' });
        expect(droppedEvents).toHaveLength(1);
        const mockFile = new File(['abc'], 'track.flac');
        expect(bridge.getPathForFile(mockFile)).toBe('C:\\Music\\track.flac');
        unsub();
    });

    it('proxies only configured HTTPS server origins when ignore_ssl is enabled', async () => {
        localStorage.setItem(
            'store_auth',
            JSON.stringify({
                state: {
                    currentServer: { url: 'https://selfsigned.local:4533' },
                    serverList: {},
                },
            }),
        );

        let ignoreSsl = false;
        const invokeFn = vi.fn(async (cmd: string) => {
            if (cmd === 'proxy_http_request') {
                return {
                    bodyBase64: btoa(JSON.stringify({ ok: true })),
                    headers: { 'content-type': 'application/json' },
                    status: 200,
                    statusText: 'OK',
                };
            }
            return undefined;
        });
        const fallback: AxiosAdapter = vi.fn(async (cfg) => ({
            config: cfg,
            data: { fallback: true },
            headers: {},
            status: 200,
            statusText: 'OK',
        }));

        const adapter = createTauriIgnoreSslAdapter(
            invokeFn as unknown as TauriInvokeFn,
            fallback,
            () => ignoreSsl,
        );
        const cfg = {
            headers: {},
            method: 'get',
            url: 'https://selfsigned.local:4533/rest/ping',
        } as unknown as InternalAxiosRequestConfig;

        // Disabled -> uses fallback
        const res1 = await adapter(cfg);
        expect(res1.data).toEqual({ fallback: true });
        expect(invokeFn).not.toHaveBeenCalled();

        // Enabled + configured server -> proxies via Rust
        ignoreSsl = true;
        const res2 = await adapter(cfg);
        expect(res2.data).toEqual({ ok: true });
        expect(invokeFn).toHaveBeenCalledWith('register_allowed_server_origins', {
            urls: ['https://selfsigned.local:4533'],
        });
        expect(invokeFn).toHaveBeenCalledWith(
            'proxy_http_request',
            expect.objectContaining({
                request: expect.objectContaining({
                    method: 'GET',
                    url: 'https://selfsigned.local:4533/rest/ping',
                }),
            }),
        );

        // Unconfigured origin -> uses fallback
        const untrustedCfg = {
            headers: {},
            method: 'get',
            url: 'https://other.example.com/api',
        } as unknown as InternalAxiosRequestConfig;
        const res3 = await adapter(untrustedCfg);
        expect(res3.data).toEqual({ fallback: true });
    });

    it('builds host-specific local font URLs', () => {
        expect(buildLocalFontUrl('C:\\Fonts\\MyFont.ttf', { isWindows: true })).toBe(
            'http://feishin.localhost/font?v=C%3A%5CFonts%5CMyFont.ttf',
        );
        expect(buildLocalFontUrl('/Library/Fonts/MyFont.ttf', { isWindows: false })).toBe(
            'feishin://localhost/font?v=%2FLibrary%2FFonts%2FMyFont.ttf',
        );
    });

    it('decodes binary proxy response frames without double JSON parsing and honors AbortSignal', async () => {
        localStorage.setItem(
            'store_auth',
            JSON.stringify({
                state: {
                    currentServer: { url: 'https://selfsigned.local:4533' },
                    serverList: {},
                },
            }),
        );

        const encoder = new TextEncoder();
        const metaBytes = encoder.encode(
            JSON.stringify({
                headers: {
                    'content-type': 'application/json; charset=utf-8',
                    'x-total-count': '42',
                },
                status: 200,
                statusText: 'OK',
            }),
        );
        const bodyBytes = encoder.encode(
            JSON.stringify({ items: [{ id: 't-1', name: 'Track 1' }] }),
        );
        const frame = new Uint8Array(4 + metaBytes.byteLength + bodyBytes.byteLength);
        new DataView(frame.buffer).setUint32(0, metaBytes.byteLength, true);
        frame.set(metaBytes, 4);
        frame.set(bodyBytes, 4 + metaBytes.byteLength);

        const invokeFn = vi.fn(async (cmd: string) => {
            if (cmd === 'proxy_http_request') {
                return frame.buffer;
            }
            return undefined;
        });
        const fallback: AxiosAdapter = vi.fn();

        const adapter = createTauriIgnoreSslAdapter(
            invokeFn as unknown as TauriInvokeFn,
            fallback,
            () => true,
        );
        const cfg = {
            headers: {},
            method: 'get',
            url: 'https://selfsigned.local:4533/api/song',
        } as unknown as InternalAxiosRequestConfig;

        const res = await adapter(cfg);
        expect(res.status).toBe(200);
        expect(res.headers['x-total-count']).toBe('42');
        expect(res.data).toEqual({ items: [{ id: 't-1', name: 'Track 1' }] });

        const controller = new AbortController();
        controller.abort();
        await expect(
            adapter({ ...cfg, signal: controller.signal } as unknown as InternalAxiosRequestConfig),
        ).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    });

    it('proxies transient login origins and configured remoteUrl under ignore_ssl and formats macOS scheme URLs', async () => {
        clearTransientServerOriginsForTest();
        localStorage.setItem(
            'store_auth',
            JSON.stringify({
                state: {
                    currentServer: {
                        remoteUrl: 'https://remote-lan.local:4533',
                        url: 'https://primary.local:4533',
                    },
                },
            }),
        );

        const encodeFrame = (payload: unknown) => {
            const metaBytes = new TextEncoder().encode(
                JSON.stringify({
                    headers: { 'content-type': 'application/json' },
                    status: 200,
                    statusText: 'OK',
                }),
            );
            const bodyBytes = new TextEncoder().encode(JSON.stringify(payload));
            const buf = new Uint8Array(4 + metaBytes.byteLength + bodyBytes.byteLength);
            new DataView(buf.buffer).setUint32(0, metaBytes.byteLength, true);
            buf.set(metaBytes, 4);
            buf.set(bodyBytes, 4 + metaBytes.byteLength);
            return buf;
        };

        const invokeFn = vi.fn(async (cmd: string) => {
            if (cmd === 'register_allowed_server_origins') return undefined;
            if (cmd === 'proxy_http_request') return encodeFrame({ ok: true });
            return undefined;
        });
        const fallback = vi.fn(async () => ({
            config: {},
            data: { fallback: true },
            headers: {},
            status: 200,
            statusText: 'OK',
        })) as unknown as AxiosAdapter;

        const adapter = createTauriIgnoreSslAdapter(
            invokeFn as unknown as TauriInvokeFn,
            fallback,
            () => true,
        );

        // New server being authenticated before persistence in store_auth
        allowTransientServerOrigin('https://new-self-signed.local:4533/auth/login');
        const loginRes = await adapter({
            method: 'post',
            url: 'https://new-self-signed.local:4533/auth/login',
        } as unknown as InternalAxiosRequestConfig);
        expect(loginRes.data).toEqual({ ok: true });
        expect(fallback).not.toHaveBeenCalled();

        // New HTTP LAN server being authenticated before persistence in store_auth
        allowTransientServerOrigin('http://192.168.1.20:4533/auth/login');
        const lanRes = await adapter({
            method: 'post',
            url: 'http://192.168.1.20:4533/auth/login',
        } as unknown as InternalAxiosRequestConfig);
        expect(lanRes.data).toEqual({ ok: true });
        expect(fallback).not.toHaveBeenCalled();

        // String rejection from Tauri invoke is normalized into AxiosError(ERR_NETWORK)
        const failingInvoke = vi.fn(async (cmd: string) => {
            if (cmd === 'register_allowed_server_origins') return undefined;
            if (cmd === 'proxy_http_request') throw 'Proxy request failed: connection refused';
            return undefined;
        });
        const failingAdapter = createTauriIgnoreSslAdapter(
            failingInvoke as unknown as TauriInvokeFn,
            fallback,
            () => true,
        );
        await expect(
            failingAdapter({
                method: 'post',
                url: 'http://192.168.1.20:4533/auth/login',
            } as unknown as InternalAxiosRequestConfig),
        ).rejects.toMatchObject({
            code: 'ERR_NETWORK',
            message: 'Proxy request failed: connection refused',
        });

        // Configured remoteUrl also routes through proxy
        const remoteRes = await adapter({
            method: 'get',
            url: 'https://remote-lan.local:4533/rest/ping',
        } as unknown as InternalAxiosRequestConfig);
        expect(remoteRes.data).toEqual({ ok: true });
        expect(fallback).not.toHaveBeenCalled();

        // macOS WKWebView custom scheme URLs use <scheme>://localhost/...
        const macRuntime = { host: 'tauri' as const, isWindows: false };
        expect(
            buildLocalCoverCacheUrl(
                'https://music.local:4533/rest/getCoverArt?id=al-1',
                'al-1',
                macRuntime,
                'high',
            ),
        ).toMatch(/^hibiki-cover:\/\/localhost\/cache\/\?/);
        expect(buildLocalFontUrl('/Users/test/Fonts/Custom.woff2', macRuntime)).toBe(
            'feishin://localhost/font?v=%2FUsers%2Ftest%2FFonts%2FCustom.woff2',
        );

        clearTransientServerOriginsForTest();
    });
});

// @vitest-environment jsdom
import type { Event, EventCallback } from '@tauri-apps/api/event';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { VISUALIZER_PORT_CHANNEL } from '/@/shared/backend/constants';
import { encodeVisualizerPacket } from '/@/shared/backend/visualizer-packet';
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

    it('pre-hydrates runtime info and routes mpvPlayerListener + ipc events', async () => {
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
        bridge.mpvPlayerListener.rendererPlayPause(playPauseSpy);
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
            method: 'remoteUpdateState',
            params: { event: 'playback', field: 'status', value: PlayerStatus.PLAYING },
        });
    });

    it('pulls binary visualizer packets with 1-in-flight backpressure into MessagePort', async () => {
        const packet = encodeVisualizerPacket(3, 48_000, new Uint8Array([1, 2, 3, 4]));
        const expectedBytes = new Uint8Array(packet.slice(0));
        let resolveFirstRead: ((buf: ArrayBuffer) => void) | null = null;
        let readCalls = 0;

        const invokeFn = vi.fn((cmd: string) => {
            if (cmd === 'bootstrap_runtime') return Promise.resolve(BOOTSTRAP_FIXTURE);
            if (cmd === 'visualizer_read_raw') {
                readCalls += 1;
                if (readCalls === 1) {
                    return new Promise<ArrayBuffer>((resolve) => {
                        resolveFirstRead = resolve;
                    });
                }
                return Promise.resolve(new ArrayBuffer(0));
            }
            return Promise.resolve(undefined);
        });

        const receivedPackets: ArrayBuffer[] = [];
        let transferredPort: MessagePort | null = null;
        const postMessageSpy = vi
            .spyOn(window, 'postMessage')
            .mockImplementation((data: unknown, _target?: unknown, transfer?: unknown) => {
                const payload = data as { sessionId?: string; type?: string };
                const ports = Array.isArray(transfer) ? (transfer as MessagePort[]) : [];
                if (payload?.type === VISUALIZER_PORT_CHANNEL && ports[0]) {
                    transferredPort = ports[0];
                    transferredPort.onmessage = (ev) => {
                        receivedPackets.push(ev.data as ArrayBuffer);
                    };
                    transferredPort.start();
                }
            });

        const bridge = await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn: invokeFn as unknown as TauriInvokeFn,
            listenFn: vi.fn(async () => () => {}) as any,
            subscribeDragDrop: async () => () => {},
        });

        const stop = bridge.hostBridge.audio.openVisualizerStream!('vis-test-1');
        expect(postMessageSpy).toHaveBeenCalledTimes(1);
        expect(transferredPort).not.toBeNull();
        expect(readCalls).toBe(1);

        // Even after waiting longer than the 30ms cadence, no second read starts while the first is in flight
        await new Promise((r) => setTimeout(r, 45));
        expect(readCalls).toBe(1);

        resolveFirstRead!(packet);
        await new Promise((r) => setTimeout(r, 20));

        expect(receivedPackets.length).toBe(1);
        expect(new Uint8Array(receivedPackets[0])).toEqual(expectedBytes);

        stop();
        postMessageSpy.mockRestore();
        const callsAfterStop = readCalls;
        await new Promise((r) => setTimeout(r, 45));
        expect(readCalls).toBe(callsAfterStop);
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
        expect(buildLocalFontUrl('C:\\Fonts\\MyFont.ttf', { host: 'electron' })).toBe(
            'feishin:C:\\Fonts\\MyFont.ttf',
        );
        expect(buildLocalFontUrl('C:\\Fonts\\MyFont.ttf', { host: 'tauri', isWindows: true })).toBe(
            'http://feishin.localhost/font?v=C%3A%5CFonts%5CMyFont.ttf',
        );
        expect(
            buildLocalFontUrl('/Library/Fonts/MyFont.ttf', { host: 'tauri', isWindows: false }),
        ).toBe('feishin://localhost/font?v=%2FLibrary%2FFonts%2FMyFont.ttf');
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

    it('routes full remote queue updates over raw binary IPC and exposes client presence', async () => {
        const handlers = new Map<string, EventCallback<unknown>>();
        const invokeFn = vi.fn(async (cmd: string, args?: unknown) => {
            if (cmd === 'bootstrap_runtime') return BOOTSTRAP_FIXTURE;
            if (
                cmd === 'backend_request' &&
                (args as { method?: string })?.method === 'remoteGetClientCount'
            ) {
                return { count: 2, method: 'remoteGetClientCount' };
            }
            if (cmd === 'backend_request') return { method: 'remoteUpdateQueue' };
            if (cmd === 'remote_update_queue_raw') return { method: 'remoteUpdateQueue' };
            return undefined;
        });

        const bridge = await createTauriDesktopBridge({
            installHttpProxy: false,
            invokeFn: invokeFn as unknown as TauriInvokeFn,
            listenFn: vi.fn(async (event: string, cb: EventCallback<unknown>) => {
                handlers.set(event, cb);
                return vi.fn();
            }) as any,
            subscribeDragDrop: async () => () => {},
        });

        bridge.remote.updateQueue('uid-42');
        expect(invokeFn).toHaveBeenCalledWith('backend_request', {
            method: 'remoteUpdateQueue',
            params: { currentUniqueId: 'uid-42' },
        });

        bridge.remote.updateQueue('uid-42', [
            {
                album: 'A',
                artistName: 'B',
                duration: 120_000,
                id: 's-1',
                imageUrl: null,
                name: 'Song 1',
                uniqueId: 'uid-42',
            },
        ]);
        const rawCall = invokeFn.mock.calls.find(([cmd]) => cmd === 'remote_update_queue_raw');
        expect(rawCall).toBeDefined();
        expect(ArrayBuffer.isView(rawCall![1])).toBe(true);
        const decoded = JSON.parse(new TextDecoder().decode(rawCall![1] as Uint8Array));
        expect(decoded.currentUniqueId).toBe('uid-42');
        expect(decoded.items).toHaveLength(1);

        expect(await bridge.remote.getClientCount!()).toBe(2);

        const presenceSpy = vi.fn();
        const unsub = bridge.remote.onClientsChanged!(presenceSpy);
        handlers.get('remote-clients-changed')?.({
            event: 'remote-clients-changed',
            id: 2,
            payload: { count: 1 },
        } as Event<unknown>);
        expect(presenceSpy).toHaveBeenCalledWith({ count: 1 });
        unsub();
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

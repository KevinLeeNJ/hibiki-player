import type {
    AudioBackendEvent,
    HostBridge,
    MemoryPressureLevel,
} from '/@/shared/backend/protocol';
import type { LyricsBindingRecord } from '/@/shared/backend/storage';
import type {
    BilibiliAuthStatus,
    BilibiliPage,
    BilibiliPlayUrl,
    BilibiliQrCode,
    BilibiliQrPollResult,
    CoverArtFetchResult,
    CoverCacheStats,
    EnrichedMetadata,
    ResolvedStreamUrl,
    ServerApiCacheRecord,
    ServerLyricsCacheRecord,
    ServerSyncResult,
    StreamingSearchResponse,
    StreamingTrack,
    UserSourceRecord,
    UserSourceStatus,
} from '/@/shared/backend/streaming';
import type {
    AutoDiscoverBridge,
    CustomTheme,
    CustomThemesBridge,
    DlnaDevice,
    DlnaPlayerBridge,
    DlnaPlayerListenerBridge,
    GroupMember,
    MprisBridge,
    SpeakerProperties,
} from '/@/shared/desktop-bridge';

import type { TauriEventHub } from './tauri-bridge-events';
import type { TauriInvokeFn } from './tauri-http-proxy';

import { type AudioSnapshot, type VisualizerSamples } from '/@/shared/backend/audio';
import {
    AUDIO_EVENT_CHANNEL,
    MEDIA_SESSION_EVENT_CHANNEL,
    MEMORY_PRESSURE_EVENT_CHANNEL,
    VISUALIZER_PORT_CHANNEL,
} from '/@/shared/backend/constants';
import { type MediaSessionAction } from '/@/shared/backend/media-session';
import { type DiscoveredServerItem, PlayerRepeat, PlayerStatus } from '/@/shared/types/types';

export type BackendRequestFn = <T = any>(method: string, params?: unknown) => Promise<T>;

const VISUALIZER_POLL_INTERVAL_MS = 30;
const VISUALIZER_MIN_PACKET_BYTES = 12;

const REPEAT_TO_MPRIS: Record<PlayerRepeat, string> = {
    [PlayerRepeat.ALL]: 'Playlist',
    [PlayerRepeat.NONE]: 'None',
    [PlayerRepeat.ONE]: 'Track',
};

export function createAutoDiscoverBridge(request: BackendRequestFn): AutoDiscoverBridge {
    return {
        discover: async (onReply) => {
            const res = await request<{ servers: DiscoveredServerItem[] }>('autodiscover', {
                timeoutMs: 3000,
            });
            for (const server of res.servers ?? []) {
                onReply(server);
            }
        },
    };
}

export function createCustomThemesBridge(
    invokeFn: TauriInvokeFn,
    request: BackendRequestFn,
    events: TauriEventHub,
): CustomThemesBridge {
    return {
        get: async () => (await request<{ themes: CustomTheme[] }>('customThemesGet')).themes,
        onUpdate: (cb) => events.on('custom-themes-updated', (themes) => cb(themes)),
        openFolder: () => invokeFn<boolean>('open_themes_folder'),
        reload: async () => (await request<{ themes: CustomTheme[] }>('customThemesReload')).themes,
    };
}

export function createDlnaBridges(
    request: BackendRequestFn,
    events: TauriEventHub,
): { dlnaPlayer: DlnaPlayerBridge; dlnaPlayerListener: DlnaPlayerListenerBridge } {
    const fire = (method: string, params?: unknown) => {
        void request(method, params).catch(() => {});
    };
    const onEv = <T>(channel: string, cb: (event: unknown, payload: T) => void) =>
        events.on(channel, (payload) => cb(undefined, payload as T));

    const dlnaPlayer: DlnaPlayerBridge = {
        addGroupMember: async (device: DlnaDevice) =>
            (await request('dlnaGroupAddMember', device)).data,
        cancelSpeedFile: () => {},
        checkSpeedFile: async () => null,
        clearNextUrl: () => fire('dlnaClearNext'),
        connect: async (device: DlnaDevice) => (await request('dlnaConnect', device)).data,
        createSpeedProxy: async () => null,
        destroySpeedProxy: () => {},
        disconnect: async () => (await request('dlnaDisconnect')).data,
        disconnectPassive: async () => (await request('dlnaDisconnectPassive')).data,
        discover: async () => (await request('dlnaDiscover')).data,
        getGroupState: async (): Promise<GroupMember[]> =>
            (await request('dlnaGroupGetState')).data,
        getPosition: async () => (await request('dlnaGetPosition')).data,
        getSpeakerProperties: async (deviceId): Promise<null | SpeakerProperties> =>
            (await request('dlnaGetSpeakerProperties', { deviceId })).data,
        mute: (muted) => fire('dlnaMute', { muted }),
        pause: () => fire('dlnaPause'),
        play: () => fire('dlnaPlay'),
        playUrl: (url, metadata, options) => fire('dlnaPlayUrl', { metadata, url, ...options }),
        prepareSpeedFile: async () => null,
        removeGroupMember: async (deviceId) =>
            (await request('dlnaGroupRemoveMember', { deviceId })).data,
        seek: (seconds) => fire('dlnaSeek', { seconds }),
        setGroupMemberMute: (deviceId, muted) => fire('dlnaGroupMemberMute', { deviceId, muted }),
        setGroupMemberVolume: (deviceId, volume) =>
            fire('dlnaGroupMemberVolume', { deviceId, volume }),
        setNextUrl: (url, metadata) => fire('dlnaSetNextUrl', { metadata, url }),
        setRadioMode: (enabled) => fire('dlnaSetRadioMode', { enabled }),
        setSpeakerProperty: (deviceId, property, value) =>
            fire('dlnaSetSpeakerProperty', { deviceId, property, value }),
        stop: () => fire('dlnaStop'),
        volume: (volume) => fire('dlnaVolume', { volume }),
    };

    const dlnaPlayerListener: DlnaPlayerListenerBridge = {
        rendererCurrentTime: (cb) => onEv('renderer-dlna-current-time', cb),
        rendererDlnaConnectPlayback: (cb) => onEv('renderer-dlna-connect-playback', cb),
        rendererDlnaDiscoveryUpdate: (cb) => onEv('renderer-dlna-discovery-update', cb),
        rendererDlnaGroupMemberVolume: (cb) => onEv('renderer-dlna-group-member-volume', cb),
        rendererDlnaGroupState: (cb) => onEv('renderer-dlna-group-state', cb),
        rendererDlnaPrevTrack: (cb) => events.on('renderer-dlna-prev-track', () => cb(undefined)),
        rendererDlnaToast: (cb) => onEv('renderer-dlna-toast', cb),
        rendererDlnaTrackEnded: (cb) => onEv('renderer-dlna-track-ended', cb),
        rendererDlnaTransportState: (cb) => onEv('renderer-dlna-transport-state', cb),
        rendererDlnaVolume: (cb) => onEv('renderer-dlna-volume', cb),
        rendererTrackEnded: (cb) => onEv('renderer-dlna-track-ended', cb),
    };

    return { dlnaPlayer, dlnaPlayerListener };
}

export function createHostBridge(
    request: BackendRequestFn,
    events: TauriEventHub,
    invokeFn: TauriInvokeFn,
): HostBridge {
    return {
        audio: {
            command: async (command) => {
                await request(command.method, 'params' in command ? command.params : undefined);
            },
            onEvent: (listener) =>
                events.on(AUDIO_EVENT_CHANNEL, (payload) => listener(payload as AudioBackendEvent)),
            openVisualizerStream: (sessionId) => {
                let stopped = false;
                let timer: null | ReturnType<typeof setTimeout> = null;
                const { port1, port2 } = new MessageChannel();
                window.postMessage({ sessionId, type: VISUALIZER_PORT_CHANNEL }, '*', [port2]);

                const pollNext = async () => {
                    if (stopped) return;
                    try {
                        const payload = await invokeFn<ArrayBuffer | Uint8Array>(
                            'visualizer_read_raw',
                        );
                        if (stopped) return;
                        if (
                            payload instanceof ArrayBuffer &&
                            payload.byteLength >= VISUALIZER_MIN_PACKET_BYTES
                        ) {
                            port1.postMessage(payload, [payload]);
                        } else if (
                            ArrayBuffer.isView(payload) &&
                            payload.byteLength >= VISUALIZER_MIN_PACKET_BYTES
                        ) {
                            port1.postMessage(payload);
                        }
                    } catch {
                        // Transient read failure; retry on next scheduled tick unless stopped
                    }
                    if (!stopped) {
                        timer = setTimeout(() => {
                            timer = null;
                            void pollNext();
                        }, VISUALIZER_POLL_INTERVAL_MS);
                    }
                };
                void pollNext();

                return () => {
                    stopped = true;
                    if (timer !== null) {
                        clearTimeout(timer);
                        timer = null;
                    }
                    port1.close();
                };
            },
            snapshot: async () => (await request<{ snapshot: AudioSnapshot }>('snapshot')).snapshot,
            visualizerSamples: async () =>
                (await request<{ samples: null | VisualizerSamples }>('visualizerSamples')).samples,
        },
        backend: {
            health: () => request('health'),
            listOutputDevices: () => request('listOutputDevices'),
            onMemoryPressure: (listener) =>
                events.on(MEMORY_PRESSURE_EVENT_CHANNEL, (level) =>
                    listener(level as MemoryPressureLevel),
                ),
        },
        coverCache: {
            get: async (cacheKey, targetUrl, headers) => {
                const res = await request<CoverArtFetchResult & { method: string }>('coverArtGet', {
                    cacheKey,
                    ...(headers ? { headers } : {}),
                    targetUrl,
                });
                return {
                    contentType: res.contentType,
                    dataBase64: res.dataBase64,
                    error: res.error,
                    status: res.status,
                };
            },
            getStats: async () => {
                const res = await request<CoverCacheStats & { method: string }>('coverArtGetStats');
                return {
                    diskBytes: res.diskBytes,
                    fileCount: res.fileCount,
                    lyricsCacheEntries: res.lyricsCacheEntries,
                    maxDiskBytes: res.maxDiskBytes,
                    metadataBytes: res.metadataBytes,
                    metadataEntries: res.metadataEntries,
                    serverCacheBytes: res.serverCacheBytes,
                    serverCacheEntries: res.serverCacheEntries,
                    waveformEntries: res.waveformEntries,
                };
            },
            setMaxSize: async (maxDiskBytes) =>
                (
                    await request<{ maxDiskBytes: number }>('coverArtSetMaxSize', {
                        maxDiskBytes,
                    })
                ).maxDiskBytes,
        },
        localLibrary: {
            delete: async (libraryId) =>
                (await request<{ data: unknown }>('localLibraryDelete', { libraryId })).data,
            query: async <T = unknown>(
                libraryId: string,
                action: string,
                params?: Record<string, unknown>,
            ) =>
                (
                    await request<{ data: T }>('localLibraryQuery', {
                        ...(params ?? {}),
                        action,
                        libraryId,
                    })
                ).data,
            register: async (params) =>
                (await request<{ data: unknown }>('localLibraryRegister', params)).data,
            scan: async (libraryId, full = false) =>
                (
                    await request<{
                        data: { count: number; folderCount: number; scanning: boolean };
                    }>('localLibraryScan', { full, libraryId })
                ).data,
            scanStatus: async (libraryId) =>
                (
                    await request<{
                        data: { count: number; folderCount: number; scanning: boolean };
                    }>('localLibraryScanStatus', { libraryId })
                ).data,
        },
        lyrics: createLyricsBridge(request),
        mediaSession: {
            onAction: (listener) =>
                events.on(MEDIA_SESSION_EVENT_CHANNEL, (action) =>
                    listener(action as MediaSessionAction),
                ),
            sync: async (state) =>
                (await request<{ actions: MediaSessionAction[] }>('syncMediaSession', state))
                    .actions,
        },
        metadata: {
            clearCache: async () => {
                await request('metadataCacheClear');
            },
            enrich: async (params) =>
                (await request<{ data: EnrichedMetadata }>('metadataEnrich', params)).data,
        },
        serverCache: {
            clear: async (serverId) => {
                await request('serverCacheClear', serverId ? { serverId } : {});
            },
            get: async (serverId, cacheKey, allowStale = false) =>
                (
                    await request<{ data: null | ServerApiCacheRecord }>('serverCacheGet', {
                        allowStale,
                        cacheKey,
                        serverId,
                    })
                ).data,
            getServerLyrics: async (params) =>
                (
                    await request<{ data: null | ServerLyricsCacheRecord }>(
                        'serverLyricsCacheGet',
                        params,
                    )
                ).data,
            invalidate: async (serverId, categories = [], entityId) =>
                (
                    await request<{ data: { removed: number } }>('serverCacheInvalidate', {
                        categories,
                        ...(entityId ? { entityId } : {}),
                        serverId,
                    })
                ).data.removed,
            purgeServer: async (serverId, isLocal) => {
                await request('serverCachePurgeServer', { isLocal, serverId });
            },
            put: async (params) => {
                await request('serverCachePut', params);
            },
            putServerLyrics: async (params) => {
                await request('serverLyricsCachePut', params);
            },
            reconcileEntities: async (serverId, refs) => {
                await request('serverCacheReconcileEntities', { refs, serverId });
            },
            syncWatermark: async (serverId, watermark) =>
                (
                    await request<{ data: ServerSyncResult }>('serverCacheSyncWatermark', {
                        serverId,
                        watermark,
                    })
                ).data,
        },
        streaming: {
            biliAuthLogout: async () => {
                await request('streamingBiliAuthLogout');
            },
            biliAuthStatus: async (refresh = false) =>
                (
                    await request<{ data: BilibiliAuthStatus }>('streamingBiliAuthStatus', {
                        refresh,
                    })
                ).data,
            biliPages: async (bvid) =>
                (
                    await request<{ data: { pages: BilibiliPage[] } }>('streamingBiliPages', {
                        bvid,
                    })
                ).data.pages,
            biliPlayUrl: async (bvid, cid) =>
                (
                    await request<{ data: BilibiliPlayUrl }>('streamingBiliPlayUrl', {
                        bvid,
                        ...(cid !== undefined ? { cid } : {}),
                    })
                ).data,
            biliQrGenerate: async () =>
                (await request<{ data: BilibiliQrCode }>('streamingBiliQrGenerate')).data,
            biliQrPoll: async (qrcodeKey) =>
                (
                    await request<{ data: BilibiliQrPollResult }>('streamingBiliQrPoll', {
                        qrcodeKey,
                    })
                ).data,
            biliRelated: async (bvid) =>
                (
                    await request<{ data: { items: StreamingTrack[] } }>('streamingBiliRelated', {
                        bvid,
                    })
                ).data.items,
            resolveUrl: async (params) =>
                (await request<{ data: ResolvedStreamUrl }>('streamingResolveUrl', params)).data,
            search: async (params) =>
                (await request<{ data: StreamingSearchResponse }>('streamingSearch', params)).data,
            userSources: {
                activate: async (id) =>
                    (await request<{ data: UserSourceStatus }>('userSourceActivate', { id })).data,
                delete: async (id) =>
                    (await request<{ data: { deleted: boolean } }>('userSourceDelete', { id })).data
                        .deleted,
                importScript: async (script, activate = true) =>
                    (
                        await request<{ data: UserSourceRecord }>('userSourceImport', {
                            activate,
                            script,
                        })
                    ).data,
                list: async () =>
                    (await request<{ data: { items: UserSourceRecord[] } }>('userSourceList')).data
                        .items,
                status: async () =>
                    (await request<{ data: UserSourceStatus }>('userSourceStatus')).data,
            },
        },
        waveform: {
            clear: async () => {
                await request('waveformClear');
            },
            get: async (cacheKey) =>
                (await request<{ peaks: null | number[] }>('waveformGet', { cacheKey })).peaks,
            put: async (cacheKey, peaks) => {
                await request('waveformPut', { cacheKey, peaks });
            },
        },
    };
}

export function createMprisBridge(request: BackendRequestFn, events: TauriEventHub): MprisBridge {
    const patch = (data: Record<string, unknown>) => {
        void request('mprisUpdate', data).catch(() => {});
    };

    return {
        requestPosition: (cb) => void events.on('request-position', cb),
        requestSeek: (cb) => void events.on('request-seek', cb),
        requestToggleRepeat: (cb) => void events.on('mpris-request-toggle-repeat', cb),
        requestToggleShuffle: (cb) => void events.on('mpris-request-toggle-shuffle', cb),
        requestVolume: (cb) => void events.on('request-volume', cb),
        updateLyrics: (lyrics) => patch({ lyrics }),
        updatePosition: (positionSec) => patch({ positionSec }),
        updateRepeat: (repeat) => patch({ repeat: REPEAT_TO_MPRIS[repeat] }),
        updateSeek: (seekSec) => patch({ seekSec }),
        updateShuffle: (shuffle) => patch({ shuffle }),
        updateSong: (song, imageUrl) => patch({ imageUrl: imageUrl ?? null, song: song ?? null }),
        updateStatus: (status) =>
            patch({
                playbackStatus:
                    status === PlayerStatus.PLAYING
                        ? 'Playing'
                        : status === PlayerStatus.STOPPED
                          ? 'Stopped'
                          : 'Paused',
            }),
        updateVolume: (volume) => patch({ volume: Number(volume) }),
    };
}

function createLyricsBridge(request: BackendRequestFn): HostBridge['lyrics'] {
    const japaneseOp = async (op: string, text: string) =>
        (await request<{ result: any }>('japaneseLyrics', { op, text })).result;

    return {
        cascadeWordLevelLyrics: async (fallbacks, options, scope, song) =>
            (await request('lyricsCascadeWordLevel', { fallbacks, options, scope, song })).data,
        clearLyricsCache: async () => {
            await request('lyricsClearCache');
        },
        convertFurigana: (text) => japaneseOp('convertFurigana', text),
        convertFuriganaFragment: (text) => japaneseOp('convertFuriganaFragment', text),
        convertRomaji: (text) => japaneseOp('convertRomaji', text),
        convertRomajiTokens: (text) => japaneseOp('convertRomajiTokens', text),
        getLyricsBinding: async (scope) =>
            (await request('lyricsBindingGet', { scope })).binding ?? null,
        getRemoteLyricsByRemoteId: async (query, options) =>
            (await request('lyricsGetByRemoteId', { options, query })).data,
        getRemoteLyricsBySong: async (song, options, scope) =>
            (await request('lyricsGetBySong', { options, scope, song })).data,
        listLyricsBindings: async () => {
            const all: LyricsBindingRecord[] = [];
            for (;;) {
                const { bindings } = await request<{ bindings: LyricsBindingRecord[] }>(
                    'lyricsBindingList',
                    { limit: 100, offset: all.length },
                );
                all.push(...bindings);
                if (bindings.length < 100) return all;
            }
        },
        parseLyricsTextTokens: (text) => japaneseOp('parseLyricsTextTokens', text),
        searchRemoteLyrics: async (params, sources) =>
            (await request('lyricsSearch', { params, sources })).data,
        setLyricsBinding: async (scope, binding) => {
            await request('lyricsBindingPut', { binding, scope });
        },
    };
}

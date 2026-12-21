import type {
    AudioBackendEvent,
    HostBridge,
    MemoryPressureLevel,
} from '/@/shared/backend/protocol';
import type { LyricsBindingRecord } from '/@/shared/backend/storage';
import type {
    BilibiliPage,
    CoverArtFetchResult,
    CoverCacheStats,
    EnrichedMetadata,
    ServerApiCacheRecord,
    ServerLyricsCacheRecord,
    ServerSyncResult,
    StreamingSearchResponse,
} from '/@/shared/backend/streaming';
import type {
    AutoDiscoverBridge,
    CustomTheme,
    CustomThemesBridge,
    DiscordRpcActivity,
    DiscordRpcBridge,
    DlnaDevice,
    DlnaPlayerBridge,
    DlnaPlayerListenerBridge,
    GroupMember,
    MprisBridge,
    RemoteBridge,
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
const remoteQueueEncoder = new TextEncoder();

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

export function createDiscordRpcBridge(request: BackendRequestFn): DiscordRpcBridge {
    const fire = (method: string, params?: unknown) => {
        void request(method, params).catch(() => {});
    };
    const toEpoch = (value?: Date | number): number | undefined =>
        value instanceof Date ? Math.floor(value.getTime() / 1000) : value;

    return {
        clearActivity: () => fire('discordRpcClearActivity'),
        initialize: async (clientId) => {
            await request('discordRpcInitialize', { clientId });
        },
        isConnected: async () => {
            try {
                return Boolean(
                    (await request<{ connected: boolean }>('discordRpcIsConnected')).connected,
                );
            } catch {
                return false;
            }
        },
        quit: () => fire('discordRpcQuit'),
        setActivity: (activity: DiscordRpcActivity) =>
            fire('discordRpcSetActivity', {
                ...activity,
                endTimestamp: toEpoch(activity.endTimestamp),
                startTimestamp: toEpoch(activity.startTimestamp),
            }),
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
    invokeFn: TauriInvokeFn,
    request: BackendRequestFn,
    events: TauriEventHub,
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

                // Strict 1-in-flight binary pull loop: avoids Tauri Channel's unbounded
                // webview.eval + fetch('http://ipc.localhost/plugin:__TAURI_CHANNEL__|fetch')
                // queue buildup when the JS main thread is busy.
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
            biliPages: async (bvid) =>
                (
                    await request<{ data: { pages: BilibiliPage[] } }>('streamingBiliPages', {
                        bvid,
                    })
                ).data.pages,
            search: async (params) =>
                (await request<{ data: StreamingSearchResponse }>('streamingSearch', params)).data,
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

export function createRemoteBridge(
    invokeFn: TauriInvokeFn,
    request: BackendRequestFn,
    events: TauriEventHub,
): RemoteBridge {
    const state = { enabled: false, password: '', port: 4333, username: '' };
    const fire = (method: string, params: unknown) => {
        void request(method, params).catch(() => {});
    };
    const configure = () => invokeFn<null | string>('remote_configure_host', { ...state });

    return {
        getClientCount: async () =>
            Number((await request<{ count?: number }>('remoteGetClientCount')).count ?? 0),
        onClientsChanged: (cb) =>
            events.on('remote-clients-changed', (payload) =>
                cb({ count: Number(payload?.count ?? 0) }),
            ),
        requestAddToPlaylist: (cb) => void events.on('request-add-to-playlist', cb),
        requestAlbums: (cb) => void events.on('request-albums', cb),
        requestClearQueue: (cb) => void events.on('request-clear-queue', cb),
        requestFavorite: (cb) => void events.on('request-favorite', cb),
        requestPlayAlbum: (cb) => void events.on('request-play-album', cb),
        requestPlaylists: (cb) => void events.on('request-playlists', cb),
        requestPlayPlaylist: (cb) => void events.on('request-play-playlist', cb),
        requestPlayRadio: (cb) => void events.on('request-play-radio', cb),
        requestPlayTrack: (cb) => void events.on('request-play-track', cb),
        requestPlayTrackRadio: (cb) => void events.on('request-play-track-radio', cb),
        requestPosition: (cb) => void events.on('request-position', cb),
        requestQueueJump: (cb) => void events.on('request-queue-jump', cb),
        requestRadio: (cb) => void events.on('request-radio', cb),
        requestRating: (cb) => void events.on('request-rating', cb),
        requestRemoveFromQueue: (cb) => void events.on('request-remove-from-queue', cb),
        requestReorderQueue: (cb) => void events.on('request-reorder-queue', cb),
        requestSeek: (cb) => void events.on('request-seek', cb),
        requestTracks: (cb) => void events.on('request-tracks', cb),
        requestVolume: (cb) => void events.on('request-volume', cb),
        respondAlbums: (requestId, hasMore, items) =>
            fire('remoteRespond', {
                data: { hasMore, items, requestId },
                event: 'albums-response',
                requestId,
            }),
        respondOperation: (requestId, error) =>
            fire('remoteRespond', {
                data: { error, requestId },
                event: 'operation-ack',
                requestId,
            }),
        respondPlaylists: (requestId, hasMore, items) =>
            fire('remoteRespond', {
                data: { hasMore, items, requestId },
                event: 'playlists-response',
                requestId,
            }),
        respondRadio: (requestId, hasMore, items) =>
            fire('remoteRespond', {
                data: { hasMore, items, requestId },
                event: 'radio-response',
                requestId,
            }),
        respondTracks: (requestId, hasMore, items) =>
            fire('remoteRespond', {
                data: { hasMore, items, requestId },
                event: 'tracks-response',
                requestId,
            }),
        setRemoteEnabled: (enabled) => {
            state.enabled = enabled;
            return configure();
        },
        setRemotePort: async (port) => {
            state.port = port;
            fire('remoteSetPort', { port });
            return null;
        },
        updateAccentColor: (color) => fire('remoteUpdateAccentColor', color),
        updateConfirmQueueChangesSetting: (enabled) =>
            fire('remoteUpdateConfirmQueueChanges', { enabled }),
        updateFavorite: (favorite, serverId, ids) =>
            fire('remoteUpdateFavorite', { favorite, ids, serverId }),
        updatePassword: (password) => {
            state.password = password;
            fire('remoteSetPassword', { password });
        },
        updatePlayback: (playback) =>
            fire('remoteUpdateState', { event: 'playback', field: 'status', value: playback }),
        updatePosition: (position) =>
            fire('remoteUpdateState', { event: 'position', field: 'position', value: position }),
        updateQueue: (currentUniqueId, items) => {
            if (items !== undefined && items.length > 0) {
                const payloadBytes = remoteQueueEncoder.encode(
                    JSON.stringify({ currentUniqueId, items }),
                );
                void invokeFn('remote_update_queue_raw', payloadBytes).catch(() => {});
                return;
            }
            fire(
                'remoteUpdateQueue',
                items === undefined ? { currentUniqueId } : { currentUniqueId, items },
            );
        },
        updateRadioStatus: (status) => fire('remoteUpdateRadioStatus', status),
        updateRating: (rating, serverId, ids) =>
            fire('remoteUpdateRating', { ids, rating, serverId }),
        updateRepeat: (repeat) =>
            fire('remoteUpdateState', { event: 'repeat', field: 'repeat', value: repeat }),
        updateSetting: (enabled, port, username, password) => {
            state.enabled = enabled;
            state.port = port;
            state.username = username;
            state.password = password;
            return configure();
        },
        updateShuffle: (shuffle) =>
            fire('remoteUpdateState', { event: 'shuffle', field: 'shuffle', value: shuffle }),
        updateSong: (song, imageUrl) =>
            fire('remoteUpdateSong', { imageUrl: imageUrl ?? null, song: song ?? null }),
        updateUsername: (username) => {
            state.username = username;
            fire('remoteSetUsername', { username });
        },
        updateVolume: (volume) =>
            fire('remoteUpdateState', { event: 'volume', field: 'volume', value: volume }),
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

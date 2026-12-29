import type {
    AudioBackendEvent,
    HostBridge,
    MemoryPressureLevel,
} from '/@/shared/backend/protocol';
import type { BackendMethod } from '/@/shared/backend/rpc.generated';
import type { LyricsBindingRecord } from '/@/shared/backend/storage';
import type {
    BilibiliPage,
    CoverArtFetchResult,
    CoverCacheStats,
    StreamingTrack,
} from '/@/shared/backend/streaming';
import type {
    AutoDiscoverBridge,
    CustomTheme,
    CustomThemesBridge,
    DlnaPlayerBridge,
    DlnaPlayerListenerBridge,
    MprisBridge,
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

export type BackendRequestFn = ReturnType<typeof createBackendRequest>;

export function createBackendRequest(invoke: TauriInvokeFn) {
    const request = async <T = unknown>(method: BackendMethod, params?: unknown) => {
        try {
            return await invoke<T>(
                'backend_request',
                params === undefined ? { method } : { method, params },
            );
        } catch (error) {
            if (error instanceof Error) throw error;
            throw new Error(typeof error === 'string' && error.trim() ? error : String(error));
        }
    };

    return Object.assign(request, {
        async data<T>(method: BackendMethod, params?: unknown): Promise<T> {
            return (await request<{ data: T }>(method, params)).data;
        },
        async send(method: BackendMethod, params?: unknown): Promise<void> {
            await request(method, params);
        },
    });
}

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
    const fire = (method: BackendMethod, params?: unknown) => {
        void request(method, params).catch(() => {});
    };
    const onEv = <T>(channel: string, cb: (event: unknown, payload: T) => void) =>
        events.on(channel, (payload) => cb(undefined, payload as T));

    const dlnaPlayer: DlnaPlayerBridge = {
        addGroupMember: (device) => request.data('dlnaGroupAddMember', device),
        cancelSpeedFile: () => {},
        checkSpeedFile: async () => null,
        clearNextUrl: () => fire('dlnaClearNext'),
        connect: (device) => request.data('dlnaConnect', device),
        createSpeedProxy: async () => null,
        destroySpeedProxy: () => {},
        disconnect: () => request.data('dlnaDisconnect'),
        disconnectPassive: () => request.data('dlnaDisconnectPassive'),
        discover: () => request.data('dlnaDiscover'),
        getGroupState: () => request.data('dlnaGroupGetState'),
        getPosition: () => request.data('dlnaGetPosition'),
        getSpeakerProperties: (deviceId) => request.data('dlnaGetSpeakerProperties', { deviceId }),
        mute: (muted) => fire('dlnaMute', { muted }),
        pause: () => fire('dlnaPause'),
        play: () => fire('dlnaPlay'),
        playUrl: (url, metadata, options) => fire('dlnaPlayUrl', { metadata, url, ...options }),
        prepareSpeedFile: async () => null,
        removeGroupMember: (deviceId) => request.data('dlnaGroupRemoveMember', { deviceId }),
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
            command: (command) =>
                request.send(command.method, 'params' in command ? command.params : undefined),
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
            delete: (libraryId) => request.data('localLibraryDelete', { libraryId }),
            query: (libraryId, action, params) =>
                request.data('localLibraryQuery', { ...params, action, libraryId }),
            register: (params) => request.data('localLibraryRegister', params),
            scan: (libraryId, full = false) =>
                request.data('localLibraryScan', { full, libraryId }),
            scanStatus: (libraryId) => request.data('localLibraryScanStatus', { libraryId }),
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
            clearCache: () => request.send('metadataCacheClear'),
            enrich: (params) => request.data('metadataEnrich', params),
            getCachedGenres: (params) => request.data('metadataGetCachedGenres', params),
        },
        recommendation: {
            analyzeRemoteTracks: (params) =>
                request.data('recommendationAnalyzeRemoteTracks', params),
            clearTrackGenres: (params) => request.data('recommendationClearTrackGenres', params),
            genreBackfillStatus: () => request.data('recommendationGenreBackfillStatus'),
            genres: (params) => request.data('recommendationGenres', params),
            getClassifications: (params) =>
                request.data('recommendationGetClassifications', params),
            modelControl: (params) => request.data('recommendationModelControl', params),
            modelStatus: (params) => request.data('recommendationModelStatus', params),
            recommendAlbums: (req) => request.data('recommendAlbums', req),
            recommendSongs: (req) => request.data('recommendSongs', req),
            recordPlaybackEvent: (event) => request.data('recordPlaybackEvent', event),
            resolveGenres: (params) => request.data('recommendationResolveGenres', params),
            setTrackGenres: (params) => request.data('recommendationSetTrackGenres', params),
            startGenreBackfill: (params) =>
                request.data('recommendationStartGenreBackfill', params),
        },
        serverCache: {
            clear: (serverId) => request.send('serverCacheClear', serverId ? { serverId } : {}),
            get: (serverId, cacheKey, allowStale = false) =>
                request.data('serverCacheGet', { allowStale, cacheKey, serverId }),
            getServerLyrics: (params) => request.data('serverLyricsCacheGet', params),
            invalidate: async (serverId, categories = [], entityId) =>
                (
                    await request.data<{ removed: number }>('serverCacheInvalidate', {
                        categories,
                        ...(entityId ? { entityId } : {}),
                        serverId,
                    })
                ).removed,
            purgeServer: (serverId, isLocal) =>
                request.send('serverCachePurgeServer', { isLocal, serverId }),
            put: (params) => request.send('serverCachePut', params),
            putServerLyrics: (params) => request.send('serverLyricsCachePut', params),
            reconcileEntities: (serverId, refs) =>
                request.send('serverCacheReconcileEntities', { refs, serverId }),
            syncWatermark: (serverId, watermark) =>
                request.data('serverCacheSyncWatermark', { serverId, watermark }),
        },
        streaming: {
            accountPlaylists: async (platform) =>
                (
                    await request.data<{
                        items: import('/@/shared/backend/streaming').StreamingPlaylist[];
                    }>('streamingAccountPlaylists', { platform })
                ).items,
            albumDetail: (params) => request.data('streamingAlbumDetail', params),
            artistAlbums: (params) => request.data('streamingArtistAlbums', params),
            artistDetail: (params) => request.data('streamingArtistDetail', params),
            artistTopSongs: (params) => request.data('streamingArtistTopSongs', params),
            authLogout: (platform) => request.send('streamingAuthLogout', { platform }),
            authStatus: (platform, refresh = false) =>
                request.data('streamingAuthStatus', {
                    ...(platform ? { platform } : {}),
                    refresh,
                }),
            biliPages: async (bvid) =>
                (await request.data<{ pages: BilibiliPage[] }>('streamingBiliPages', { bvid }))
                    .pages,
            biliPlayUrl: (bvid, cid) =>
                request.data('streamingBiliPlayUrl', {
                    bvid,
                    ...(cid !== undefined ? { cid } : {}),
                }),
            biliRelated: async (bvid) =>
                (await request.data<{ items: StreamingTrack[] }>('streamingBiliRelated', { bvid }))
                    .items,
            dailyRecommend: (platforms) =>
                request.data('streamingDailyRecommend', platforms ? { platforms } : {}),
            playlistAddTracks: (platform, playlistId, trackIds) =>
                request.send('streamingPlaylistAddTracks', { platform, playlistId, trackIds }),
            playlistCreate: (platform, name) =>
                request.data('streamingPlaylistCreate', { name, platform }),
            playlistDelete: (platform, playlistId) =>
                request.send('streamingPlaylistDelete', { platform, playlistId }),
            playlistRemoveTracks: (platform, playlistId, trackIds) =>
                request.send('streamingPlaylistRemoveTracks', { platform, playlistId, trackIds }),
            playlistRename: (platform, playlistId, name) =>
                request.send('streamingPlaylistRename', { name, platform, playlistId }),
            playlistTracks: (platform, playlistId) =>
                request.data('streamingPlaylistTracks', { platform, playlistId }),
            qrGenerate: (platform, channel) =>
                request.data('streamingQrGenerate', {
                    ...(channel ? { channel } : {}),
                    platform,
                }),
            qrPoll: (platform, qrcodeKey) =>
                request.data('streamingQrPoll', { platform, qrcodeKey }),
            relatedArtists: (params) => request.data('streamingRelatedArtists', params),
            resolveUrl: (params) => request.data('streamingResolveUrl', params),
            scrobble: async (params) =>
                (
                    await request.data<{
                        results: import('/@/shared/backend/streaming').StreamingScrobbleResult[];
                    }>('streamingScrobble', params)
                ).results,
            search: (params) => request.data('streamingSearch', params),
            similarSongs: (params) => request.data('streamingSimilarSongs', params),
            trackLike: (platform, trackId, like) =>
                request.send('streamingTrackLike', { like, platform, trackId }),
        },
        waveform: {
            clear: () => request.send('waveformClear'),
            get: async (cacheKey) =>
                (await request<{ peaks: null | number[] }>('waveformGet', { cacheKey })).peaks,
            put: (cacheKey, peaks) => request.send('waveformPut', { cacheKey, peaks }),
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
    const japaneseOp = async <T>(op: string, text: string): Promise<T> =>
        (await request<{ result: T }>('japaneseLyrics', { op, text })).result;

    return {
        cascadeWordLevelLyrics: (fallbacks, options, scope, song) =>
            request.data('lyricsCascadeWordLevel', { fallbacks, options, scope, song }),
        clearLyricsCache: () => request.send('lyricsClearCache'),
        convertFurigana: (text) => japaneseOp('convertFurigana', text),
        convertFuriganaFragment: (text) => japaneseOp('convertFuriganaFragment', text),
        convertRomaji: (text) => japaneseOp('convertRomaji', text),
        convertRomajiTokens: (text) => japaneseOp('convertRomajiTokens', text),
        getBilibili: (params) => request.data('lyricsGetBilibili', params),
        getLyricsBinding: async (scope) =>
            (
                await request<{ binding: LyricsBindingRecord['binding'] | null }>(
                    'lyricsBindingGet',
                    { scope },
                )
            ).binding ?? null,
        getRemoteLyricsByRemoteId: (query, options) =>
            request.data('lyricsGetByRemoteId', { options, query }),
        getRemoteLyricsBySong: (song, options, scope) =>
            request.data('lyricsGetBySong', { options, scope, song }),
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
        searchRemoteLyrics: (params, sources) => request.data('lyricsSearch', { params, sources }),
        setLyricsBinding: (scope, binding) => request.send('lyricsBindingPut', { binding, scope }),
    };
}

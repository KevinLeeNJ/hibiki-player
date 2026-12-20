import type {
    ArtworkOp,
    BatchProgress,
    ReadLocalImageResult,
    ReadSongMetadataBatchResult,
    TagValue,
    WriteSongTagsBatchResult,
} from '/@/shared/types/tag-editor';

import type {
    CustomTheme,
    DesktopEnv,
    DesktopFileDialogOptions,
    DesktopIpcEvent,
    DiscordRpcActivity,
    DlnaDevice,
    FileDropEvent,
    GroupMember,
    RemoteListRequestPayload,
    SpeakerProperties,
    TrackMetadata,
} from './types';

import { PlayerData, QueueSong } from '/@/shared/types/domain-types';
import {
    RemoteAlbumItem,
    RemotePlaylistItem,
    RemoteQueueItem,
    RemoteRadioItem,
    RemoteTrackItem,
    ServerRadioStatus,
} from '/@/shared/types/remote-types';
import {
    DiscoveredServerItem,
    Play,
    PlayerRepeat,
    PlayerStatus,
    TitleTheme,
} from '/@/shared/types/types';

export interface AutoDiscoverBridge {
    discover: (onReply: (server: DiscoveredServerItem) => void) => Promise<void>;
}

export interface BrowserBridge {
    clearCache: () => Promise<void>;
    devtools: () => void;
    exit: () => void;
    maximize: () => void;
    minimize: () => void;
    quit: () => void;
    unmaximize: () => void;
}

export interface CustomThemesBridge {
    get: () => Promise<CustomTheme[]>;
    onUpdate: (cb: (themes: CustomTheme[]) => void) => () => void;
    openFolder: () => Promise<boolean>;
    reload: () => Promise<CustomTheme[]>;
}

export interface DiscordRpcBridge {
    clearActivity: () => void;
    initialize: (clientId: string) => Promise<any>;
    isConnected: () => Promise<any>;
    quit: () => void;
    setActivity: (activity: DiscordRpcActivity) => void;
}

export interface DlnaPlayerBridge {
    addGroupMember: (device: DlnaDevice) => Promise<{ success: boolean }>;
    cancelSpeedFile: (data: { preservePitch: boolean; speed: number; url: string }) => void;
    checkSpeedFile: (data: {
        preservePitch: boolean;
        speed: number;
        url: string;
    }) => Promise<null | string>;
    clearNextUrl: () => void;
    connect: (device: DlnaDevice) => Promise<{
        currentDuration: number;
        currentPosition: number;
        currentTransportState: string;
        currentUri: string;
        nextUri: string;
        success: boolean;
        volume: number;
    }>;
    createSpeedProxy: (data: {
        offset: number;
        preservePitch: boolean;
        speed: number;
        url: string;
    }) => Promise<null | string>;
    destroySpeedProxy: () => void;
    disconnect: () => Promise<boolean>;
    disconnectPassive: () => Promise<boolean>;
    discover: () => Promise<DlnaDevice[]>;
    getGroupState: () => Promise<GroupMember[]>;
    getPosition: () => Promise<number>;
    getSpeakerProperties: (deviceId: string) => Promise<null | SpeakerProperties>;
    mute: (muted: boolean) => void;
    pause: () => void;
    play: () => void;
    playUrl: (
        url: string,
        metadata: TrackMetadata,
        options?: { isMuted?: boolean; positionOffset?: number; seekTo?: number },
    ) => void;
    prepareSpeedFile: (data: {
        offset: number;
        preservePitch: boolean;
        speed: number;
        url: string;
    }) => Promise<any>;
    removeGroupMember: (deviceId: string) => Promise<{ success: boolean }>;
    seek: (seconds: number) => void;
    setGroupMemberMute: (deviceId: string, muted: boolean) => void;
    setGroupMemberVolume: (deviceId: string, vol: number) => void;
    setNextUrl: (url: string, metadata: TrackMetadata) => void;
    setRadioMode: (enabled: boolean) => void;
    setSpeakerProperty: (
        deviceId: string,
        property: keyof SpeakerProperties,
        value: boolean | number,
    ) => void;
    stop: () => void;
    volume: (value: number) => void;
}

export interface DlnaPlayerListenerBridge {
    rendererCurrentTime: (cb: (event: DesktopIpcEvent, time: number) => void) => () => void;
    rendererDlnaConnectPlayback: (
        cb: (
            event: DesktopIpcEvent,
            info: {
                duration: number;
                nextUri: string;
                position: number;
                transportState: string;
                uri: string;
            },
        ) => void,
    ) => () => void;
    rendererDlnaDiscoveryUpdate: (
        cb: (event: DesktopIpcEvent, devices: DlnaDevice[]) => void,
    ) => () => void;
    rendererDlnaGroupMemberVolume: (
        cb: (event: DesktopIpcEvent, payload: { deviceId: string; volume: number }) => void,
    ) => () => void;
    rendererDlnaGroupState: (
        cb: (event: DesktopIpcEvent, state: GroupMember[]) => void,
    ) => () => void;
    rendererDlnaPrevTrack: (cb: (event: DesktopIpcEvent) => void) => () => void;
    rendererDlnaToast: (
        cb: (
            event: DesktopIpcEvent,
            payload: { message: string; type: 'error' | 'info' | 'warning' },
        ) => void,
    ) => () => void;
    rendererDlnaTrackEnded: (
        cb: (event: DesktopIpcEvent, payload?: { gapless?: boolean }) => void,
    ) => () => void;
    rendererDlnaTransportState: (cb: (event: DesktopIpcEvent, state: string) => void) => () => void;
    rendererDlnaVolume: (cb: (event: DesktopIpcEvent, volume: number) => void) => () => void;
    rendererTrackEnded: (
        cb: (event: DesktopIpcEvent, payload?: { gapless?: boolean }) => void,
    ) => () => void;
}

export interface FileDropBridge {
    getPathForFile: (file: File) => string;
    onFileDrop: (listener: (event: FileDropEvent) => void) => () => void;
}

export interface IpcBridge {
    removeAllListeners: (channel: string) => void;
    removeListener: (channel: string, listener: (event: any, ...args: any[]) => void) => void;
    send: (channel: string, ...args: any[]) => void;
}

export interface LocalSettingsBridge {
    disableMediaKeys: () => void;
    enableMediaKeys: () => void;
    env: DesktopEnv;
    fontError: (cb: (file: string) => void) => void;
    get: (property: string) => Promise<any>;
    openFileSelector: (options?: DesktopFileDialogOptions) => Promise<any>;
    openFolderSelector?: (options?: DesktopFileDialogOptions) => Promise<null | string>;
    passwordGet: (server: string) => Promise<null | string>;
    passwordRemove: (server: string) => void;
    passwordSet: (password: string, server: string) => Promise<boolean>;
    restart: () => void;
    set: (
        property: string,
        value: boolean | Record<string, unknown> | string | string[] | undefined,
    ) => void;
    setSync: (
        property: string,
        value: boolean | null | Record<string, unknown> | string | string[],
    ) => Promise<any>;
    setZoomFactor: (zoomFactor: number) => void;
    themeSet: (theme: TitleTheme) => void;
}

export interface MprisBridge {
    requestPosition: (cb: (data: { position: number }) => void) => void;
    requestSeek: (cb: (data: { offset: number }) => void) => void;
    requestToggleRepeat: (cb: (data: { repeat: PlayerRepeat }) => void) => void;
    requestToggleShuffle: (cb: (data: { shuffle: boolean }) => void) => void;
    requestVolume: (cb: (data: { volume: number }) => void) => void;
    updateLyrics: (lyrics: string) => void;
    updatePosition: (timeSec: number) => void;
    updateRepeat: (repeat: PlayerRepeat) => void;
    updateSeek: (timeSec: number) => void;
    updateShuffle: (shuffle: boolean) => void;
    updateSong: (song: QueueSong | undefined, imageUrl?: null | string) => void;
    updateStatus: (status: PlayerStatus) => void;
    updateVolume: (volume: number) => void;
}

export interface MpvPlayerBridge {
    autoNext: (url?: string) => void;
    cleanup: () => Promise<any>;
    currentTime: () => void;
    getAudioDevices: () => Promise<any>;
    getCurrentTime: () => Promise<any>;
    getMetadata: () => Promise<any>;
    getStreamMetadata: () => Promise<any>;
    initialize: (data: {
        extraParameters?: string[];
        properties?: Record<string, any>;
    }) => Promise<any>;
    isRunning: () => Promise<any>;
    mute: (mute: boolean) => void;
    next: () => void;
    pause: () => void;
    play: () => void;
    previous: () => void;
    quit: () => void;
    restart: (data: {
        binaryPath?: string;
        extraParameters?: string[];
        properties?: Record<string, any>;
    }) => Promise<any>;
    seek: (seconds: number) => void;
    seekTo: (seconds: number) => void;
    setProperties: (data: Record<string, any>) => void;
    setQueue: (current?: string, next?: string, pause?: boolean) => void;
    setQueueNext: (url?: string) => void;
    stop: () => void;
    updateMetadata: (data: PlayerData) => void;
    volume: (value: number) => void;
}

export interface MpvPlayerListenerBridge {
    rendererAutoNext: (cb: (data: PlayerData) => void) => void;
    rendererCurrentTime: (cb: (data: number) => void) => void;
    rendererError: (cb: (data: string) => void) => void;
    rendererMpvReconnect: (cb: () => void) => void;
    rendererNext: (cb: (data: PlayerData) => void) => void;
    rendererNextAlbum: (cb: (data: PlayerData) => void) => void;
    rendererPause: (cb: (data: PlayerData) => void) => void;
    rendererPlay: (cb: (data: PlayerData) => void) => void;
    rendererPlayerFallback: (cb: (data: boolean) => void) => void;
    rendererPlayPause: (cb: (data: PlayerData) => void) => void;
    rendererPrevious: (cb: (data: PlayerData) => void) => void;
    rendererPreviousAlbum: (cb: (data: PlayerData) => void) => void;
    rendererQuit: (cb: () => void) => void;
    rendererSkipBackward: (cb: (data: PlayerData) => void) => void;
    rendererSkipForward: (cb: (data: PlayerData) => void) => void;
    rendererStop: (cb: (data: PlayerData) => void) => void;
    rendererToggleRepeat: (cb: (data: PlayerData) => void) => void;
    rendererToggleShuffle: (cb: (data: PlayerData) => void) => void;
    rendererTrackEnded: (cb: () => void) => void;
    rendererVolumeDown: (cb: (data: PlayerData) => void) => void;
    rendererVolumeMute: (cb: (data: PlayerData) => void) => void;
    rendererVolumeUp: (cb: (data: PlayerData) => void) => void;
}

export interface RemoteBridge {
    getClientCount?: () => Promise<number>;
    onClientsChanged?: (cb: (data: { count: number }) => void) => () => void;
    requestAddToPlaylist: (
        cb: (data: { playlistId: string; requestId?: string; songId: string }) => void,
    ) => void;
    requestAlbums: (cb: (data: RemoteListRequestPayload) => void) => void;
    requestClearQueue: (cb: (data: { requestId?: string }) => void) => void;
    requestFavorite: (
        cb: (data: { favorite: boolean; id: string; serverId: string }) => void,
    ) => void;
    requestPlayAlbum: (
        cb: (data: { id: string; playType?: Play; requestId?: string }) => void,
    ) => void;
    requestPlaylists: (cb: (data: RemoteListRequestPayload) => void) => void;
    requestPlayPlaylist: (
        cb: (data: { id: string; playType?: Play; requestId?: string }) => void,
    ) => void;
    requestPlayRadio: (cb: (data: { id: string }) => void) => void;
    requestPlayTrack: (
        cb: (data: { id: string; playType?: Play; requestId?: string }) => void,
    ) => void;
    requestPlayTrackRadio: (
        cb: (data: { id: string; playType: Play; requestId?: string }) => void,
    ) => void;
    requestPosition: (cb: (data: { position: number }) => void) => void;
    requestQueueJump: (cb: (data: { uniqueId: string }) => void) => void;
    requestRadio: (cb: (data: RemoteListRequestPayload) => void) => void;
    requestRating: (cb: (data: { id: string; rating: number; serverId: string }) => void) => void;
    requestRemoveFromQueue: (cb: (data: { uniqueId: string }) => void) => void;
    requestReorderQueue: (
        cb: (data: { edge: 'bottom' | 'top'; targetUniqueId: string; uniqueId: string }) => void,
    ) => void;
    requestSeek: (cb: (data: { offset: number }) => void) => void;
    requestTracks: (cb: (data: RemoteListRequestPayload) => void) => void;
    requestVolume: (cb: (data: { volume: number }) => void) => void;
    respondAlbums: (requestId: string, hasMore: boolean, items: RemoteAlbumItem[]) => void;
    respondOperation: (requestId: string, error?: string) => void;
    respondPlaylists: (requestId: string, hasMore: boolean, items: RemotePlaylistItem[]) => void;
    respondRadio: (requestId: string, hasMore: boolean, items: RemoteRadioItem[]) => void;
    respondTracks: (requestId: string, hasMore: boolean, items: RemoteTrackItem[]) => void;
    setRemoteEnabled: (enabled: boolean) => Promise<null | string>;
    setRemotePort: (port: number) => Promise<null | string>;
    updateAccentColor: (color: { dark: string; light: string }) => void;
    updateConfirmQueueChangesSetting: (enabled: boolean) => void;
    updateFavorite: (favorite: boolean, serverId: string, ids: string[]) => void;
    updatePassword: (password: string) => void;
    updatePlayback: (playback: PlayerStatus) => void;
    updatePosition: (timeSec: number) => void;
    updateQueue: (currentUniqueId: null | string, items?: RemoteQueueItem[]) => void;
    updateRadioStatus: (status: ServerRadioStatus['data']) => void;
    updateRating: (rating: number, serverId: string, ids: string[]) => void;
    updateRepeat: (repeat: string) => void;
    updateSetting: (
        enabled: boolean,
        port: number,
        username: string,
        password: string,
    ) => Promise<null | string>;
    updateShuffle: (shuffle: boolean) => void;
    updateSong: (song: QueueSong | undefined, imageUrl?: null | string) => void;
    updateUsername: (username: string) => void;
    updateVolume: (volume: number) => void;
}

export interface UtilsBridge {
    cancelReadSongMetadata: () => void;
    customCssUpdatedListener: (
        cb: (data: { content?: string; exists?: boolean; path?: string }) => void,
    ) => () => void;
    disableAutoUpdates: () => boolean;
    download: (url: string) => void;
    exportDiagnostics: (payload?: {
        logLevel?: null | string;
        rendererSettings?: null | Record<string, unknown>;
        server?: null | Record<string, unknown>;
    }) => Promise<{ canceled: boolean; path?: string }>;
    forceGarbageCollection: () => boolean;
    getCustomCss: () => Promise<
        | undefined
        | {
              content: string;
              exists: boolean;
              path?: string;
          }
    >;
    isLinux: () => boolean;
    isMacOS: () => boolean;
    isWindows: () => boolean;
    mainMessageListener: (
        cb: (data: { message: string; type: 'error' | 'info' | 'success' | 'warning' }) => void,
    ) => void;
    offBatchProgress: (cb: (event: DesktopIpcEvent, data: BatchProgress) => void) => void;
    onBatchProgress: (cb: (event: DesktopIpcEvent, data: BatchProgress) => void) => void;
    openApplicationDirectory: () => Promise<any>;
    openCustomCssFolder: () => Promise<any>;
    openItem: (path: string) => Promise<any>;
    openLogsFolder: () => Promise<any>;
    playerErrorListener: (cb: (data: { code: number }) => void) => void;
    purgeMemoryCaches: () => void;
    readLocalImage: (filePath: string) => Promise<ReadLocalImageResult>;
    readSongMetadataBatch: (filePaths: string[]) => Promise<ReadSongMetadataBatchResult>;
    rendererHotkeyAction: (cb: (action: string) => void) => () => void;
    rendererOpenCommandPalette: (cb: () => void) => void;
    rendererOpenCreatePlaylist: (cb: () => void) => void;
    rendererOpenManageServers: (cb: () => void) => void;
    rendererOpenReleaseNotes: (cb: () => void) => void;
    rendererOpenSettings: (cb: () => void) => void;
    rendererTogglePrivateMode: (cb: () => void) => void;
    rendererToggleSidebar: (cb: () => void) => void;
    rendererUpdateAvailable: (cb: (version: string) => void) => void;
    saveCustomCss: (content: string) => Promise<any>;
    separator: '/' | '\\';
    setInputFocused: (focused: boolean) => void;
    startPowerSaveBlocker: (full: boolean) => Promise<any>;
    stopPowerSaveBlocker: () => Promise<any>;
    writeSongTagsBatch: (
        filePaths: string[],
        edits: Record<string, TagValue>,
        removed: string[],
        artworkOp?: ArtworkOp,
    ) => Promise<WriteSongTagsBatchResult>;
}

export interface VisualizerBridge {
    setLocalSurfaceVisible: (visible: boolean) => void;
}

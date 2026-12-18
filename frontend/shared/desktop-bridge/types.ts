export interface BootstrapRuntimeInfo {
    disableAutoUpdates: boolean;
    env: DesktopEnv;
    host: DesktopHostKind;
    isLinux: boolean;
    isMacOS: boolean;
    isWindows: boolean;
    platform: DesktopPlatform;
    separator: '/' | '\\';
}

export interface CustomTheme {
    app?: Record<string, unknown>;
    colors?: Record<string, unknown>;
    error?: string;
    extends?: string;
    filename: string;
    id: string;
    label: string;
    mantineOverride?: Record<string, unknown>;
    mode: 'dark' | 'light';
    stylesheetContents?: string[];
    warnings?: string[];
}

export interface DesktopEnv {
    LEGACY_AUTHENTICATION: boolean;
    REMOTE_URL: string;
    SERVER_LOCK: boolean;
    SERVER_NAME: string;
    SERVER_TYPE: null | string;
    SERVER_URL: string;
    START_MAXIMIZED: boolean | undefined;
}

export interface DesktopFileDialogFilter {
    extensions: string[];
    name: string;
}

export interface DesktopFileDialogOptions {
    buttonLabel?: string;
    defaultPath?: string;
    filters?: DesktopFileDialogFilter[];
    message?: string;
    properties?: string[];
    title?: string;
}

export type DesktopHostKind = 'electron' | 'tauri' | 'web';

export type DesktopIpcEvent = unknown;

export type DesktopPlatform = 'darwin' | 'linux' | 'other' | 'win32';

export interface DiscordRpcActivity {
    buttons?: DiscordRpcButton[];
    details?: string;
    detailsUrl?: string;
    endTimestamp?: Date | number;
    instance?: boolean;
    joinSecret?: string;
    largeImageKey?: string;
    largeImageText?: string;
    largeImageUrl?: string;
    matchSecret?: string;
    partyId?: string;
    partyMax?: number;
    partySize?: number;
    smallImageKey?: string;
    smallImageText?: string;
    spectateSecret?: string;
    startTimestamp?: Date | number;
    state?: string;
    stateUrl?: string;
    statusDisplayType?: number;
    type?: number;
}

export interface DiscordRpcButton {
    label: string;
    url: string;
}

export interface DlnaDevice {
    controlUrl: string;
    groupCoordinatorId?: string;
    groupMembers?: DlnaDevice[];
    id: string;
    isPair?: boolean;
    location: string;
    name: string;
    renderingControlUrl: string;
}

export interface FileDropEvent {
    paths: string[];
    position?: { x: number; y: number };
    type: 'cancel' | 'drop' | 'enter' | 'over';
}

export interface GroupMember {
    device: DlnaDevice;
    isCoordinator: boolean;
    volume: number;
}

export interface RemoteListRequestPayload {
    limit?: number;
    requestId: string;
    searchTerm?: string;
    startIndex?: number;
}

export interface SpeakerProperties {
    bass: number;
    crossfade: boolean;
    ledState: boolean;
    loudness: boolean;
    touchControls: boolean;
    treble: number;
}

export interface TrackMetadata {
    albumArtUrl?: string;
    albumName?: string;
    artistName?: string;
    autoPlay?: boolean;
    duration?: number;
    mimeType?: string;
    title: string;
}

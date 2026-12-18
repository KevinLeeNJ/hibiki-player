import type { HostBridge } from '/@/shared/backend/protocol';

import type {
    AutoDiscoverBridge,
    BrowserBridge,
    CustomThemesBridge,
    DiscordRpcBridge,
    DlnaPlayerBridge,
    DlnaPlayerListenerBridge,
    FileDropBridge,
    IpcBridge,
    LocalSettingsBridge,
    MprisBridge,
    MpvPlayerBridge,
    MpvPlayerListenerBridge,
    RemoteBridge,
    UtilsBridge,
    VisualizerBridge,
} from './namespaces';
import type { BootstrapRuntimeInfo, DesktopHostKind } from './types';

export interface DesktopBridge {
    autodiscover: AutoDiscoverBridge;
    browser: BrowserBridge;
    customThemes: CustomThemesBridge;
    discordRpc: DiscordRpcBridge;
    dlnaPlayer: DlnaPlayerBridge;
    dlnaPlayerListener: DlnaPlayerListenerBridge;
    fileDrop: FileDropBridge;
    getPathForFile: (file: File) => string;
    hostBridge: HostBridge;
    ipc: IpcBridge;
    localSettings: LocalSettingsBridge;
    mpris: MprisBridge;
    mpvPlayer: MpvPlayerBridge;
    mpvPlayerListener: MpvPlayerListenerBridge;
    remote: RemoteBridge;
    runtimeInfo: BootstrapRuntimeInfo;
    utils: UtilsBridge;
    visualizer: VisualizerBridge;
}

export type RawPreloadBridge = Omit<DesktopBridge, 'fileDrop' | 'runtimeInfo'> &
    Partial<Pick<DesktopBridge, 'fileDrop' | 'runtimeInfo'>>;

export function detectDesktopHost(): DesktopHostKind {
    if (typeof window !== 'undefined') {
        const win = window as unknown as {
            __TAURI_INTERNALS__?: unknown;
            api?: RawPreloadBridge;
        };

        if (win.__TAURI_INTERNALS__ || win.api?.runtimeInfo?.host === 'tauri' || win.api) {
            return 'tauri';
        }
    }

    return 'web';
}

export function isDesktopRuntime(): boolean {
    return detectDesktopHost() !== 'web';
}

export * from './namespaces';
export * from './types';

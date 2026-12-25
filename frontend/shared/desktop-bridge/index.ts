import type { HostBridge } from '/@/shared/backend/protocol';

import type {
    AutoDiscoverBridge,
    BrowserBridge,
    CustomThemesBridge,
    DlnaPlayerBridge,
    DlnaPlayerListenerBridge,
    FileDropBridge,
    IpcBridge,
    LocalSettingsBridge,
    MprisBridge,
    PlayerListenerBridge,
    UtilsBridge,
    VisualizerBridge,
} from './namespaces';
import type { BootstrapRuntimeInfo, DesktopHostKind } from './types';

export interface DesktopBridge {
    autodiscover: AutoDiscoverBridge;
    browser: BrowserBridge;
    customThemes: CustomThemesBridge;
    dlnaPlayer: DlnaPlayerBridge;
    dlnaPlayerListener: DlnaPlayerListenerBridge;
    fileDrop: FileDropBridge;
    getPathForFile: (file: File) => string;
    hostBridge: HostBridge;
    ipc: IpcBridge;
    localSettings: LocalSettingsBridge;
    mpris: MprisBridge;
    playerListener: PlayerListenerBridge;
    runtimeInfo: BootstrapRuntimeInfo;
    utils: UtilsBridge;
    visualizer?: VisualizerBridge;
}

export type RawPreloadBridge = Omit<DesktopBridge, 'fileDrop' | 'runtimeInfo'> &
    Partial<Pick<DesktopBridge, 'fileDrop' | 'runtimeInfo'>>;

export function detectDesktopHost(): DesktopHostKind | null {
    if (typeof window !== 'undefined') {
        const win = window as unknown as {
            __TAURI_INTERNALS__?: unknown;
            api?: RawPreloadBridge;
        };

        if (win.__TAURI_INTERNALS__ || win.api?.runtimeInfo?.host === 'tauri' || win.api) {
            return 'tauri';
        }
    }

    return null;
}

export function isDesktopRuntime(): boolean {
    return detectDesktopHost() === 'tauri';
}

export * from './namespaces';
export * from './types';

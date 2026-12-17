import type {
    BootstrapRuntimeInfo,
    DesktopBridge,
    DesktopEnv,
    DesktopPlatform,
    FileDropBridge,
    FileDropEvent,
    RawPreloadBridge,
} from '/@/shared/desktop-bridge';

const DEFAULT_ENV: DesktopEnv = {
    LEGACY_AUTHENTICATION: false,
    REMOTE_URL: '',
    SERVER_LOCK: false,
    SERVER_NAME: '',
    SERVER_TYPE: null,
    SERVER_URL: 'http://',
    START_MAXIMIZED: undefined,
};

export async function createElectronDesktopBridge(raw: RawPreloadBridge): Promise<DesktopBridge> {
    const runtimeInfo = await hydrateRuntimeInfo(raw);
    const fileDrop = raw.fileDrop ?? createElectronFileDrop(raw);

    return {
        ...raw,
        fileDrop,
        getPathForFile: fileDrop.getPathForFile,
        localSettings: raw.localSettings
            ? {
                  ...raw.localSettings,
                  env: runtimeInfo.env,
              }
            : raw.localSettings,
        runtimeInfo,
        utils: raw.utils
            ? {
                  ...raw.utils,
                  disableAutoUpdates: () => runtimeInfo.disableAutoUpdates,
                  isLinux: () => runtimeInfo.isLinux,
                  isMacOS: () => runtimeInfo.isMacOS,
                  isWindows: () => runtimeInfo.isWindows,
                  separator: runtimeInfo.separator,
              }
            : raw.utils,
    };
}

function createElectronFileDrop(raw: RawPreloadBridge): FileDropBridge {
    const getPathForFile = (file: File): string => {
        if (typeof raw.getPathForFile === 'function') {
            return raw.getPathForFile(file);
        }
        return '';
    };

    const onFileDrop = (listener: (event: FileDropEvent) => void): (() => void) => {
        if (typeof window === 'undefined') {
            return () => {};
        }

        const handleDrop = (event: DragEvent) => {
            const files = event.dataTransfer?.files;
            if (!files || files.length === 0) return;

            const paths: string[] = [];
            for (const file of Array.from(files)) {
                const resolved = getPathForFile(file);
                if (resolved) paths.push(resolved);
            }

            if (paths.length > 0) {
                listener({
                    paths,
                    position: { x: event.clientX, y: event.clientY },
                    type: 'drop',
                });
            }
        };

        window.addEventListener('drop', handleDrop);
        return () => {
            window.removeEventListener('drop', handleDrop);
        };
    };

    return {
        getPathForFile,
        onFileDrop,
    };
}

async function hydrateRuntimeInfo(raw: RawPreloadBridge): Promise<BootstrapRuntimeInfo> {
    const isWindows = Boolean(raw.utils?.isWindows?.());
    const isMacOS = Boolean(raw.utils?.isMacOS?.());
    const isLinux = Boolean(raw.utils?.isLinux?.());
    const disableAutoUpdates = Boolean(raw.utils?.disableAutoUpdates?.());
    const separator: '/' | '\\' = raw.utils?.separator === '\\' || isWindows ? '\\' : '/';

    const env: DesktopEnv = {
        ...DEFAULT_ENV,
        ...(raw.localSettings?.env ?? {}),
    };

    if (env.START_MAXIMIZED === undefined && typeof raw.localSettings?.get === 'function') {
        try {
            const maximized = await raw.localSettings.get('maximized');
            if (typeof maximized === 'boolean') {
                env.START_MAXIMIZED = maximized;
            }
        } catch {
            // Keep START_MAXIMIZED undefined if preload settings query fails
        }
    }

    return {
        disableAutoUpdates,
        env,
        host: 'electron',
        isLinux,
        isMacOS,
        isWindows,
        platform: resolvePlatform(isWindows, isMacOS, isLinux),
        separator,
    };
}

function resolvePlatform(isWindows: boolean, isMacOS: boolean, isLinux: boolean): DesktopPlatform {
    if (isWindows) return 'win32';
    if (isMacOS) return 'darwin';
    if (isLinux) return 'linux';
    return 'other';
}

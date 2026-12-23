import type {
    BootstrapRuntimeInfo,
    BrowserBridge,
    DesktopBridge,
    FileDropBridge,
    FileDropEvent,
    IpcBridge,
    LocalSettingsBridge,
    PlayerListenerBridge,
    UtilsBridge,
} from '/@/shared/desktop-bridge';

import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';

import { TauriEventHub, type TauriListenFn } from './tauri-bridge-events';
import {
    type BackendRequestFn,
    createAutoDiscoverBridge,
    createCustomThemesBridge,
    createDlnaBridges,
    createHostBridge,
    createMprisBridge,
} from './tauri-bridge-services';
import { installTauriIgnoreSslAdapter, type TauriInvokeFn } from './tauri-http-proxy';

import { setAuthenticatedImageFetcher } from '/@/shared/components/image/fetch-image';
import { PlayerRepeat, PlayerStatus } from '/@/shared/types/types';

export interface CreateTauriBridgeDeps {
    installHttpProxy?: boolean;
    invokeFn?: TauriInvokeFn;
    listenFn?: TauriListenFn;
    subscribeDragDrop?: (handler: (event: FileDropEvent) => void) => Promise<() => void>;
}

export interface TauriBootstrapResponse extends BootstrapRuntimeInfo {
    ignoreCors: boolean;
    ignoreSsl: boolean;
}

const ALLOWED_SEND_CHANNELS = new Set([
    'app-restart',
    'dlna-group-member-mute',
    'logger-set-level',
    'set-global-shortcuts',
    'settings-set',
    'update-playback',
    'update-private-mode',
    'update-repeat',
    'update-shuffle',
    'update-sidebar-collapsed',
]);

const ALLOWED_LISTENER_CHANNELS = new Set([
    'custom-font-error',
    'mpris-request-toggle-repeat',
    'mpris-request-toggle-shuffle',
    'renderer-hotkey-action',
    'renderer-open-command-palette',
    'renderer-open-create-playlist',
    'renderer-open-manage-servers',
    'renderer-open-release-notes',
    'renderer-open-settings',
    'renderer-player-auto-next',
    'renderer-player-error',
    'renderer-player-next',
    'renderer-player-next-album',
    'renderer-player-pause',
    'renderer-player-play',
    'renderer-player-play-pause',
    'renderer-player-previous',
    'renderer-player-previous-album',
    'renderer-player-skip-backward',
    'renderer-player-skip-forward',
    'renderer-player-stop',
    'renderer-player-toggle-repeat',
    'renderer-player-toggle-shuffle',
    'renderer-player-track-ended',
    'renderer-player-volume-down',
    'renderer-player-volume-mute',
    'renderer-player-volume-up',
    'renderer-toggle-private-mode',
    'renderer-toggle-sidebar',
    'request-add-to-playlist',
    'request-albums',
    'request-clear-queue',
    'request-favorite',
    'request-play-album',
    'request-play-playlist',
    'request-play-radio',
    'request-play-track',
    'request-play-track-radio',
    'request-playlists',
    'request-position',
    'request-queue-jump',
    'request-radio',
    'request-rating',
    'request-remove-from-queue',
    'request-reorder-queue',
    'request-seek',
    'request-tracks',
    'request-volume',
    'update-available',
]);

let activeVisibilityCleanup: (() => void) | null = null;

export async function createTauriDesktopBridge(
    deps: CreateTauriBridgeDeps = {},
): Promise<DesktopBridge> {
    const invokeFn: TauriInvokeFn = deps.invokeFn ?? ((cmd, args) => invoke(cmd, args));
    const events = new TauriEventHub(deps.listenFn);
    const request: BackendRequestFn = (method, params) =>
        invokeFn('backend_request', params === undefined ? { method } : { method, params });

    events.on('webview://resumed', () => {
        void invokeFn<[string, unknown][]>('drain_wake_events')
            .then((queued) => {
                if (!Array.isArray(queued)) return;
                for (const [channel, payload] of queued) {
                    events.dispatch(channel, payload);
                }
            })
            .catch(() => {});
    });

    if (typeof document !== 'undefined' && typeof requestAnimationFrame === 'function') {
        activeVisibilityCleanup?.();
        const notifyPaintReady = () => {
            if (document.hidden) return;
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    void invokeFn('main_paint_ready').catch(() => {});
                });
            });
        };
        document.addEventListener('visibilitychange', notifyPaintReady);
        activeVisibilityCleanup = () => {
            document.removeEventListener('visibilitychange', notifyPaintReady);
        };
    }

    const boot = await invokeFn<TauriBootstrapResponse>('bootstrap_runtime');
    let ignoreSsl = Boolean(boot.ignoreSsl);
    const runtimeInfo: BootstrapRuntimeInfo = {
        disableAutoUpdates: boot.disableAutoUpdates,
        env: boot.env,
        host: 'tauri',
        isLinux: boot.isLinux,
        isMacOS: boot.isMacOS,
        isWindows: boot.isWindows,
        platform: boot.platform,
        separator: boot.separator,
    };

    if (deps.installHttpProxy !== false) {
        installTauriIgnoreSslAdapter(invokeFn, () => ignoreSsl);
    }

    const fileDrop = createTauriFileDrop(deps.subscribeDragDrop);
    const { dlnaPlayer, dlnaPlayerListener } = createDlnaBridges(request, events);
    const mpris = createMprisBridge(request, events);

    const localSettings = createLocalSettingsBridge(
        invokeFn,
        request,
        events,
        runtimeInfo,
        (next) => {
            ignoreSsl = next;
        },
    );

    const hostBridge = createHostBridge(request, events, invokeFn);
    const coverCache = hostBridge.coverCache;
    if (coverCache) {
        setAuthenticatedImageFetcher(async (imageRequest) => {
            const res = await coverCache.get(
                imageRequest.cacheKey,
                imageRequest.url,
                imageRequest.headers,
            );
            if (res.status !== 200 || !res.dataBase64) {
                throw new Error(res.error || `Failed to load image: ${res.status}`);
            }
            const binary = atob(res.dataBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) {
                bytes[i] = binary.charCodeAt(i);
            }
            return new Blob([bytes], { type: res.contentType || 'image/jpeg' });
        });
    }

    return {
        autodiscover: createAutoDiscoverBridge(request),
        browser: createBrowserBridge(invokeFn),
        customThemes: createCustomThemesBridge(invokeFn, request, events),
        dlnaPlayer,
        dlnaPlayerListener,
        fileDrop,
        getPathForFile: fileDrop.getPathForFile,
        hostBridge,
        ipc: createIpcBridge(invokeFn, request, events, mpris),
        localSettings,
        mpris,
        playerListener: createPlayerListenerBridge(events),
        runtimeInfo,
        utils: createUtilsBridge(invokeFn, request, events, runtimeInfo),
        visualizer: {
            setLocalSurfaceVisible: (visible) => {
                void invokeFn('visualizer_set_local_surface_visible', { visible }).catch(() => {});
            },
        },
    };
}

function createBrowserBridge(invokeFn: TauriInvokeFn): BrowserBridge {
    const fire = (cmd: string) => {
        void invokeFn(cmd).catch(() => {});
    };
    return {
        clearCache: () => invokeFn<void>('window_clear_cache'),
        devtools: () => fire('window_devtools'),
        exit: () => fire('window_close'),
        maximize: () => fire('window_maximize'),
        minimize: () => fire('window_minimize'),
        quit: () => fire('window_quit'),
        unmaximize: () => fire('window_unmaximize'),
    };
}

function createIpcBridge(
    invokeFn: TauriInvokeFn,
    request: BackendRequestFn,
    events: TauriEventHub,
    mpris: DesktopBridge['mpris'],
): IpcBridge {
    return {
        removeAllListeners: (channel) => {
            if (!ALLOWED_LISTENER_CHANNELS.has(channel)) return;
            events.removeAllListeners(channel);
        },
        removeListener: (channel, listener) => {
            if (!ALLOWED_LISTENER_CHANNELS.has(channel)) return;
            events.off(channel, listener as (payload: any) => void);
        },
        send: (channel, ...args) => {
            if (!ALLOWED_SEND_CHANNELS.has(channel)) return;
            switch (channel) {
                case 'app-restart':
                    void invokeFn('app_restart').catch(() => {});
                    break;
                case 'dlna-group-member-mute':
                    void request('dlnaGroupMemberMute', args[0]).catch(() => {});
                    break;
                case 'logger-set-level':
                    void invokeFn('set_log_level', { level: String(args[0] ?? 'info') }).catch(
                        () => {},
                    );
                    break;
                case 'set-global-shortcuts':
                    void invokeFn('set_global_shortcuts', { bindings: args[0] ?? {} }).catch(
                        () => {},
                    );
                    break;
                case 'settings-set': {
                    const data = args[0] as undefined | { property?: string; value?: unknown };
                    if (!data?.property) break;
                    if (data.value === undefined) {
                        void request('settingsDelete', { property: data.property }).catch(() => {});
                    } else {
                        void request('settingsSet', {
                            property: data.property,
                            value: data.value,
                        }).catch(() => {});
                    }
                    break;
                }
                case 'update-playback':
                    mpris.updateStatus(args[0] as PlayerStatus);
                    break;
                case 'update-repeat':
                    mpris.updateRepeat(args[0] as PlayerRepeat);
                    break;
                case 'update-shuffle':
                    mpris.updateShuffle(Boolean(args[0]));
                    break;
                default:
                    break;
            }
        },
    };
}

function createLocalSettingsBridge(
    invokeFn: TauriInvokeFn,
    request: BackendRequestFn,
    events: TauriEventHub,
    runtimeInfo: BootstrapRuntimeInfo,
    onIgnoreSslChange: (enabled: boolean) => void,
): LocalSettingsBridge {
    const writeSetting = async (property: string, value: unknown) => {
        if (property === 'ignore_ssl' && typeof value === 'boolean') {
            onIgnoreSslChange(value);
        }
        if (value === undefined || value === null) {
            await request('settingsDelete', { property });
        } else {
            await request('settingsSet', { property, value });
        }
    };

    return {
        disableMediaKeys: () => void invokeFn('disable_media_keys').catch(() => {}),
        enableMediaKeys: () => void invokeFn('enable_media_keys').catch(() => {}),
        env: runtimeInfo.env,
        fontError: (cb) => void events.on('custom-font-error', (file) => cb(String(file ?? ''))),
        get: async (property) => (await request<{ value: any }>('settingsGet', { property })).value,
        openFileSelector: (options) => invokeFn('open_file_selector', { options }),
        openFolderSelector: (options) => invokeFn('open_folder_selector', { options }),
        passwordGet: async (server) =>
            (await request<{ password: null | string }>('passwordGet', { server })).password,
        passwordRemove: (server) => {
            void request('passwordRemove', { server }).catch(() => {});
        },
        passwordSet: async (password, server) =>
            Boolean((await request<{ saved: boolean }>('passwordSet', { password, server })).saved),
        restart: () => void invokeFn('app_restart').catch(() => {}),
        set: (property, value) => {
            void writeSetting(property, value).catch(() => {});
        },
        setSync: (property, value) => writeSetting(property, value),
        setZoomFactor: (zoomFactor) => {
            void invokeFn('set_zoom_factor', { zoomFactor }).catch(() => {});
        },
        themeSet: (theme) => {
            void invokeFn('set_theme', { theme }).catch(() => {});
        },
    };
}

function createPlayerListenerBridge(events: TauriEventHub): PlayerListenerBridge {
    const on = (channel: string) => (cb: (data?: any) => void) => {
        events.on(channel, (payload) => cb(payload));
    };
    return {
        rendererAutoNext: on('renderer-player-auto-next'),
        rendererCurrentTime: on('renderer-player-current-time'),
        rendererError: on('renderer-player-error'),
        rendererNext: on('renderer-player-next'),
        rendererNextAlbum: on('renderer-player-next-album'),
        rendererPause: on('renderer-player-pause'),
        rendererPlay: on('renderer-player-play'),
        rendererPlayerFallback: on('renderer-player-fallback'),
        rendererPlayPause: on('renderer-player-play-pause'),
        rendererPrevious: on('renderer-player-previous'),
        rendererPreviousAlbum: on('renderer-player-previous-album'),
        rendererQuit: on('renderer-player-quit'),
        rendererSkipBackward: on('renderer-player-skip-backward'),
        rendererSkipForward: on('renderer-player-skip-forward'),
        rendererStop: on('renderer-player-stop'),
        rendererToggleRepeat: on('renderer-player-toggle-repeat'),
        rendererToggleShuffle: on('renderer-player-toggle-shuffle'),
        rendererTrackEnded: on('renderer-player-track-ended'),
        rendererVolumeDown: on('renderer-player-volume-down'),
        rendererVolumeMute: on('renderer-player-volume-mute'),
        rendererVolumeUp: on('renderer-player-volume-up'),
    };
}

function createTauriFileDrop(
    subscribeDragDrop?: (handler: (event: FileDropEvent) => void) => Promise<() => void>,
): FileDropBridge {
    const droppedPathByName = new Map<string, string>();
    const listeners = new Set<(event: FileDropEvent) => void>();

    const handleEvent = (ev: FileDropEvent) => {
        if (ev.type === 'drop') {
            for (const fullPath of ev.paths) {
                const name = fullPath.split(/[/\\]/).pop();
                if (name) droppedPathByName.set(name, fullPath);
            }
        }
        for (const fn of listeners) {
            try {
                fn(ev);
            } catch {
                // Isolate listener failures
            }
        }
    };

    const defaultSubscribe = async (handler: (event: FileDropEvent) => void) => {
        const webview = getCurrentWebview();
        return webview.onDragDropEvent((event) => {
            const payload = event.payload;
            if (payload.type === 'enter') {
                handler({ paths: payload.paths, position: payload.position, type: 'enter' });
            } else if (payload.type === 'over') {
                handler({ paths: [], position: payload.position, type: 'over' });
            } else if (payload.type === 'drop') {
                handler({ paths: payload.paths, position: payload.position, type: 'drop' });
            } else {
                handler({ paths: [], type: 'cancel' });
            }
        });
    };

    void (subscribeDragDrop ?? defaultSubscribe)(handleEvent).catch(() => {
        // Drag-drop listener may be unavailable in non-webview test environments
    });

    return {
        getPathForFile: (file: File) => {
            const withPath = file as File & { path?: string };
            if (typeof withPath.path === 'string' && withPath.path) {
                return withPath.path;
            }
            return droppedPathByName.get(file.name) ?? '';
        },
        onFileDrop: (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
}

function createUtilsBridge(
    invokeFn: TauriInvokeFn,
    request: BackendRequestFn,
    events: TauriEventHub,
    runtimeInfo: BootstrapRuntimeInfo,
): UtilsBridge {
    return {
        customCssUpdatedListener: (cb) => events.on('custom-css-updated', cb),
        disableAutoUpdates: () => runtimeInfo.disableAutoUpdates,
        download: (url) => {
            void invokeFn('download_url', { url }).catch(() => {});
        },
        exportDiagnostics: (payload) => invokeFn('export_diagnostics', { payload }),
        forceGarbageCollection: () => false,
        getCustomCss: async () => (await request('customCssGet')).data,
        isLinux: () => runtimeInfo.isLinux,
        isMacOS: () => runtimeInfo.isMacOS,
        isWindows: () => runtimeInfo.isWindows,
        mainMessageListener: (cb) => void events.on('toast-from-main', cb),
        openApplicationDirectory: () => invokeFn('open_application_directory'),
        openCustomCssFolder: () => invokeFn('open_custom_css_folder'),
        openItem: (path) => invokeFn('open_item', { path }),
        openLogsFolder: () => invokeFn('open_logs_folder'),
        playerErrorListener: (cb) => void events.on('player-error-listener', cb),
        purgeMemoryCaches: () => {},
        rendererHotkeyAction: (cb) => events.on('renderer-hotkey-action', cb),
        rendererOpenCommandPalette: (cb) =>
            void events.on('renderer-open-command-palette', () => cb()),
        rendererOpenCreatePlaylist: (cb) =>
            void events.on('renderer-open-create-playlist', () => cb()),
        rendererOpenManageServers: (cb) =>
            void events.on('renderer-open-manage-servers', () => cb()),
        rendererOpenReleaseNotes: (cb) => void events.on('renderer-open-release-notes', () => cb()),
        rendererOpenSettings: (cb) => void events.on('renderer-open-settings', () => cb()),
        rendererTogglePrivateMode: (cb) =>
            void events.on('renderer-toggle-private-mode', () => cb()),
        rendererToggleSidebar: (cb) => void events.on('renderer-toggle-sidebar', () => cb()),
        rendererUpdateAvailable: (cb) => void events.on('update-available', cb),
        saveCustomCss: async (content) => {
            await request('customCssSave', { content });
            return true;
        },
        separator: runtimeInfo.separator,
        setInputFocused: (focused) => {
            void invokeFn('set_input_focused', { focused }).catch(() => {});
        },
        startPowerSaveBlocker: (full) => invokeFn('power_save_blocker_start', { full }),
        stopPowerSaveBlocker: () => invokeFn('power_save_blocker_stop'),
    };
}

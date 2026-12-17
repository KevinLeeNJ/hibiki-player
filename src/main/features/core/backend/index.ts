import type { BackendEvent, MemoryPressureLevel } from '/@/shared/backend/protocol';

import { app, BrowserWindow, ipcMain, powerMonitor, WebContents } from 'electron';
import { join } from 'node:path';
import { z } from 'zod';

import { BackendClient } from './client';
import { backendExecutablePath } from './executable';
import { dispatchBackendServiceEvent, onBackendServiceEvent } from './service-events';
import { assertTrustedSender } from './trusted-sender';
import { registerVisualizerStreamIpc } from './visualizer-stream';
import { ensureWindowsMediaIdentity } from './windows-media-identity';

import { setNativeMediaKeysActive } from '/@/main/features/core/player/media-keys';
import { store } from '/@/main/features/core/settings';
import log from '/@/main/logger';
import { audioCommandSchema, AudioSnapshot } from '/@/shared/backend/audio';
import {
    AUDIO_CHANNEL,
    AUDIO_EVENT_CHANNEL,
    BACKEND_CHANNEL,
    MEDIA_SESSION_CHANNEL,
    MEDIA_SESSION_EVENT_CHANNEL,
    MEMORY_PRESSURE_EVENT_CHANNEL,
} from '/@/shared/backend/constants';
import { mediaSessionStateSchema } from '/@/shared/backend/media-session';

let backend: Promise<BackendClient> | undefined;
let quitting = false;
let shutdownComplete = false;
let shutdownPromise: Promise<void> | undefined;
let audioOwner: undefined | WebContents;
let mediaOwner: undefined | WebContents;
const audioListeners = new WeakSet<WebContents>();
const mediaListeners = new WeakSet<WebContents>();
const mediaFailures = new WeakSet<WebContents>();
const memoryPressureListeners = new Set<(level: MemoryPressureLevel) => void>();

export { onBackendServiceEvent };

export function onBackendMemoryPressure(
    listener: (level: MemoryPressureLevel) => void,
): () => void {
    memoryPressureListeners.add(listener);
    return () => {
        memoryPressureListeners.delete(listener);
    };
}

const BACKEND_RESET_SNAPSHOT: AudioSnapshot = {
    buffering: false,
    duration: 0,
    ended: false,
    error: null,
    instanceId: null,
    outputLatencyMs: 0,
    paused: true,
    position: 0,
    queueRevision: 0,
    sampleRate: 0,
    underruns: 0,
};

export async function getBackend(): Promise<BackendClient> {
    if (quitting) {
        return Promise.reject(new Error('Application is quitting'));
    }
    if (backend) {
        const observed = backend;
        const client = await observed;
        if (client.isRunning) {
            return client;
        }
        if (backend === observed) {
            backend = undefined;
        }
        return getBackend();
    }
    if (!backend) {
        const executable = backendExecutablePath(
            app.isPackaged
                ? join(process.resourcesPath, 'backend')
                : join(app.getAppPath(), 'target/debug'),
        );
        const started = BackendClient.start(
            executable,
            (message) => log.warn('Rust backend diagnostic', { message }),
            undefined,
            {
                FEISHIN_IGNORE_SSL: store.get('ignore_ssl') ? '1' : '0',
            },
        )
            .then((client) => {
                client.onEvent(forwardBackendEvent);
                client.onClose(() => {
                    if (backend === started) {
                        backend = undefined;
                    }
                    if (!quitting && audioOwner && !audioOwner.isDestroyed()) {
                        audioOwner.send(AUDIO_EVENT_CHANNEL, {
                            snapshot: BACKEND_RESET_SNAPSHOT,
                            type: 'audioStateChanged',
                        });
                    }
                });
                return client;
            })
            .catch((error: unknown) => {
                if (backend === started) {
                    backend = undefined;
                }
                log.error('Rust backend startup failed', error);
                throw error;
            });
        backend = started;
    }
    return backend;
}

function forwardBackendEvent(event: BackendEvent): void {
    if (event.type === 'memoryPressure') {
        log.info('Received OS memory pressure signal', { level: event.level });
        for (const listener of memoryPressureListeners) {
            try {
                listener(event.level);
            } catch (error) {
                log.warn('Memory pressure listener failed', { error });
            }
        }
        for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
                win.webContents.send(MEMORY_PRESSURE_EVENT_CHANNEL, event.level);
            }
        }
        return;
    }
    if (event.type === 'mediaRemoteAction') {
        if (mediaOwner && !mediaOwner.isDestroyed()) {
            mediaOwner.send(MEDIA_SESSION_EVENT_CHANNEL, event.action);
        }
        return;
    }
    if (
        event.type === 'customCssUpdated' ||
        event.type === 'customThemesUpdated' ||
        event.type === 'tagEditorProgress' ||
        event.type === 'remoteHostEvent' ||
        event.type === 'dlnaHostEvent' ||
        event.type === 'mprisAction'
    ) {
        dispatchBackendServiceEvent(event, (error, type) =>
            log.warn('Service event listener failed', { error, type }),
        );
        return;
    }
    if (audioOwner && !audioOwner.isDestroyed()) {
        audioOwner.send(AUDIO_EVENT_CHANNEL, event);
    }
}

ipcMain.handle(BACKEND_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const method = z.enum(['health', 'listOutputDevices']).parse(input);
    try {
        const client = await getBackend();
        return await client.request(method);
    } catch (error) {
        log.error('Rust backend inspection failed', { error, method });
        throw error;
    }
});

ipcMain.handle(AUDIO_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const command = audioCommandSchema.parse(input);
    watchAudioOwner(event.sender);
    try {
        const client = await getBackend();
        const result = await client.request(
            command.method,
            'params' in command ? command.params : undefined,
        );
        if ('snapshot' in result) {
            return result.snapshot;
        }
        if ('samples' in result) {
            return result.samples;
        }
        return undefined;
    } catch (error) {
        log.error('Rust audio command failed', { method: command.method });
        throw error;
    }
});

ipcMain.handle(MEDIA_SESSION_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const state = mediaSessionStateSchema.nullable().parse(input);
    const contents = event.sender;
    const window = BrowserWindow.fromWebContents(contents);
    if (state) {
        ensureWindowsMediaIdentity();
        watchMediaOwner(contents);
    } else if (mediaOwner !== contents) {
        return [];
    } else {
        mediaOwner = undefined;
    }
    try {
        const client = await getBackend();
        if (state && mediaOwner !== contents) return [];
        const result = await client.request('syncMediaSession', state);
        mediaFailures.delete(contents);
        if (mediaOwner === contents || !mediaOwner) {
            setNativeMediaKeysActive(window, Boolean(state && mediaOwner === contents));
        }
        return result.actions;
    } catch (error) {
        if (mediaOwner === contents || !mediaOwner) {
            setNativeMediaKeysActive(window, false, state !== null);
        }
        if (!mediaFailures.has(contents)) {
            mediaFailures.add(contents);
            log.warn('Native media session unavailable', { error });
        }
        throw error;
    }
});

export async function stopNativeAudioForReload(): Promise<void> {
    if (!backend || quitting) return;
    const client = await backend;
    await client.request('stop');
}

function setAudioSuspended(suspended: boolean): void {
    if (!backend || quitting) return;
    void backend
        .then((client) => client.request('setSuspended', suspended))
        .then(() => log.debug('Rust audio power state updated', { suspended }))
        .catch((error: unknown) => log.warn('Rust audio power event failed', { error, suspended }));
}

function watchAudioOwner(contents: WebContents): void {
    audioOwner = contents;
    if (audioListeners.has(contents)) return;
    audioListeners.add(contents);
    const clear = () => {
        if (audioOwner === contents) {
            audioOwner = undefined;
        }
    };
    contents.once('destroyed', clear);
    contents.on('render-process-gone', clear);
    contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) clear();
    });
}

function watchMediaOwner(contents: WebContents): void {
    mediaOwner = contents;
    if (mediaListeners.has(contents)) return;
    mediaListeners.add(contents);
    const clear = () => {
        if (mediaOwner !== contents) return;
        mediaOwner = undefined;
        setNativeMediaKeysActive(null, false);
        if (!backend || quitting) return;
        void backend
            .then((client) => client.request('syncMediaSession', null))
            .catch((error: unknown) => log.warn('Native media session cleanup failed', { error }));
    };
    contents.once('destroyed', clear);
    contents.on('render-process-gone', clear);
    contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) clear();
    });
}

void app.whenReady().then(() => {
    powerMonitor.on('suspend', () => setAudioSuspended(true));
    powerMonitor.on('resume', () => setAudioSuspended(false));
});

const visualizerStreams = registerVisualizerStreamIpc(getBackend);

export async function stopBackend(): Promise<void> {
    visualizerStreams.stopAll();
    if (!backend) {
        shutdownComplete = true;
        return;
    }
    quitting = true;
    shutdownPromise ??= backend
        .then((client) => client.stop())
        .catch(() => log.warn('Rust backend did not shut down cleanly'))
        .finally(() => {
            shutdownComplete = true;
        });
    await shutdownPromise;
}

app.on('before-quit', (event) => {
    if (!backend || shutdownComplete) {
        return;
    }
    event.preventDefault();
    if (quitting) {
        return;
    }
    void stopBackend().finally(() => app.quit());
});

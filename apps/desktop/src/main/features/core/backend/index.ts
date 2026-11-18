import {
    app,
    BrowserWindow,
    ipcMain,
    IpcMainInvokeEvent,
    powerMonitor,
    WebContents,
} from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

import { BackendClient } from './client';
import { backendExecutablePath } from './executable';
import { ensureWindowsMediaIdentity } from './windows-media-identity';

import { setNativeMediaKeysActive } from '/@/main/features/core/player/media-keys';
import log from '/@/main/logger';
import { audioCommandSchema } from '/@/shared/backend/audio';
import { AUDIO_CHANNEL, BACKEND_CHANNEL, MEDIA_SESSION_CHANNEL } from '/@/shared/backend/constants';
import { mediaSessionStateSchema } from '/@/shared/backend/media-session';

let backend: Promise<BackendClient> | undefined;
let quitting = false;
let mediaOwner: undefined | WebContents;
const mediaListeners = new WeakSet<WebContents>();
const mediaFailures = new WeakSet<WebContents>();

function assertTrustedSender(event: IpcMainInvokeEvent): void {
    if (event.senderFrame !== event.sender.mainFrame) {
        throw new Error('Backend access requires the main frame');
    }
    const expected = new URL(
        (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
            pathToFileURL(join(__dirname, '../renderer/index.html')).href,
    );
    const source = new URL(event.senderFrame.url);
    if (source.origin !== expected.origin || source.pathname !== expected.pathname) {
        throw new Error('Untrusted backend caller');
    }
}

async function getBackend(): Promise<BackendClient> {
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
                : join(app.getAppPath(), '../../target/debug'),
        );
        backend = BackendClient.start(executable, () =>
            log.warn('Rust backend emitted native diagnostics'),
        ).catch((error: unknown) => {
            backend = undefined;
            log.error('Rust backend startup failed', error);
            throw error;
        });
    }
    return backend;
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
            .catch((error: unknown) => log.warn('Windows media session cleanup failed', { error }));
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

app.on('before-quit', (event) => {
    if (!backend || quitting) {
        return;
    }
    event.preventDefault();
    quitting = true;
    void backend
        .then((client) => client.stop())
        .catch(() => log.warn('Rust backend did not shut down cleanly'))
        .finally(() => app.quit());
});

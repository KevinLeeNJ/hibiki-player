import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    nativeTheme,
    OpenDialogOptions,
    safeStorage,
    shell,
} from 'electron';
import Store from 'electron-store';
import { promises as fs } from 'fs';
import path from 'path';

import { getBackend } from '/@/main/features/core/backend';
import { onBackendServiceEvent } from '/@/main/features/core/backend/service-events';
import { assertTrustedSender, isTrustedSender } from '/@/main/features/core/backend/trusted-sender';
import log from '/@/main/logger';
import { Platform, type TitleTheme } from '/@/shared/types/types';

const getFrame = () => {
    if (process.platform === 'win32') return Platform.WINDOWS;
    if (process.platform === 'darwin') return Platform.MACOS;
    return Platform.LINUX;
};

const isDevelopment = process.env.NODE_ENV === 'development';
const defaultUserDataPath = app.getPath('userData');
const storePath = isDevelopment
    ? path.normalize(`${defaultUserDataPath}-dev`)
    : path.normalize(defaultUserDataPath);

const STORE_DEFAULTS = {
    disable_auto_updates: false,
    global_media_hotkeys: true,
    mediaSession: false,
    playbackType: 'web',
    should_prompt_accessibility: true,
    shown_accessibility_warning: false,
    visualizer_system_audio_consent_granted: false,
    window_enable_tray: true,
    window_exit_to_tray: false,
    window_minimize_to_tray: false,
    window_start_minimized: false,
    window_window_bar_style: getFrame(),
};

export const store = new Store<any>({
    beforeEachMigration: (_store, context) => {
        log.info(`settings migrate from ${context.fromVersion} → ${context.toVersion}`);
    },
    cwd: storePath,
    defaults: STORE_DEFAULTS,
    migrations: {
        '>=1.0.0': (s) => {
            s.clear();
        },
    },
});

let rustSettingsInit: null | Promise<void> = null;

function ensureRustSettings(): Promise<void> {
    rustSettingsInit ??= getBackend()
        .then((client) =>
            client.request('settingsInit', {
                defaults: STORE_DEFAULTS,
                storeDir: storePath,
            }),
        )
        .then(() => undefined)
        .catch((error) => {
            rustSettingsInit = null;
            log.warn('Failed to initialize Rust settings/custom-css service', error);
            throw error;
        });
    return rustSettingsInit;
}

onBackendServiceEvent((event) => {
    if (event.type !== 'customCssUpdated') return;
    BrowserWindow.getAllWindows().forEach((window) => {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
            window.webContents.send('custom-css-updated', {
                content: event.content,
                exists: event.exists,
                path: event.path,
            });
        }
    });
});

ipcMain.handle('settings-get', (event, data: { property: string }) => {
    assertTrustedSender(event);
    return store.get(`${data.property}`);
});

ipcMain.on('settings-set', (event, data: { property: string; value: any }) => {
    if (!isTrustedSender(event)) return;
    if (data.value === undefined) {
        store.delete(data.property);
        void ensureRustSettings()
            .then(() => getBackend())
            .then((c) => c.request('settingsDelete', { property: data.property }))
            .catch(() => {});
    } else {
        store.set(data.property, data.value);
        void ensureRustSettings()
            .then(() => getBackend())
            .then((c) => c.request('settingsSet', { property: data.property, value: data.value }))
            .catch(() => {});
    }
});

ipcMain.handle('settings-set-sync', async (event, data: { property: string; value: any }) => {
    assertTrustedSender(event);
    if (data.value === null) {
        store.delete(data.property);
        await ensureRustSettings()
            .then(() => getBackend())
            .then((c) => c.request('settingsDelete', { property: data.property }))
            .catch(() => {});
    } else {
        store.set(data.property, data.value);
        await ensureRustSettings()
            .then(() => getBackend())
            .then((c) => c.request('settingsSet', { property: data.property, value: data.value }))
            .catch(() => {});
    }
});

ipcMain.handle('password-get', async (event, server: string): Promise<null | string> => {
    assertTrustedSender(event);
    try {
        const backend = await getBackend();
        const res = await backend.request('passwordGet', { server });
        if (res.password !== null) return res.password;
    } catch (error) {
        log.warn('Rust keyring password get failed', { error, serverId: server });
    }
    // Fallback for legacy Electron safeStorage entries prior to migration.
    if (safeStorage.isEncryptionAvailable()) {
        const servers = store.get('server') as Record<string, string> | undefined;
        const encrypted = servers?.[server];
        if (encrypted) {
            return safeStorage.decryptString(Buffer.from(encrypted, 'hex'));
        }
    }
    return null;
});

ipcMain.on('password-remove', (event, server: string) => {
    if (!isTrustedSender(event)) return;
    void getBackend()
        .then((c) => c.request('passwordRemove', { server }))
        .catch(() => {});
    const passwords = store.get('server', {}) as Record<string, string>;
    if (server in passwords) {
        delete passwords[server];
        store.set({ server: passwords });
    }
    log.info('Password removed', { serverId: server });
});

ipcMain.handle('password-set', async (event, password: string, server: string) => {
    assertTrustedSender(event);
    try {
        const backend = await getBackend();
        const res = await backend.request('passwordSet', { password, server });
        if (res.saved) {
            log.info('Password saved', { serverId: server });
            return true;
        }
    } catch (error) {
        log.warn('Rust keyring password set failed', { error, serverId: server });
    }
    if (safeStorage.isEncryptionAvailable()) {
        const encrypted = safeStorage.encryptString(password);
        const passwords = store.get('server', {}) as Record<string, string>;
        passwords[server] = encrypted.toString('hex');
        store.set({ server: passwords });
        return true;
    }
    return false;
});

ipcMain.on('theme-set', (event, theme: TitleTheme) => {
    if (!isTrustedSender(event)) return;
    store.set('theme', theme);
    nativeTheme.themeSource = theme;
});

ipcMain.handle('open-file-selector', async (event, options: OpenDialogOptions) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog({
        ...options,
        properties: ['openFile'],
    });
    return result.filePaths[0] || null;
});

ipcMain.handle('custom-css-get', async (event) => {
    assertTrustedSender(event);
    await ensureRustSettings();
    const backend = await getBackend();
    const res = await backend.request('customCssGet');
    return res.data;
});

ipcMain.handle('custom-css-save', async (event, data: { content: string }) => {
    assertTrustedSender(event);
    const content = typeof data?.content === 'string' ? data.content : '';
    await ensureRustSettings();
    const backend = await getBackend();
    await backend.request('customCssSave', { content });
    return true;
});

ipcMain.handle('custom-css-open-folder', async (event) => {
    assertTrustedSender(event);
    await fs.mkdir(storePath, { recursive: true });
    await shell.openPath(storePath);
    return true;
});

app.whenReady()
    .then(() => ensureRustSettings())
    .catch((error) => log.error('Failed to start custom css watcher', error));

import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { promises as fs } from 'fs';
import path from 'path';

import { getBackend, onBackendServiceEvent } from '/@/main/features/core/backend';
import { assertTrustedSender } from '/@/main/features/core/backend/trusted-sender';
import log from '/@/main/logger';

const isDevelopment = process.env.NODE_ENV === 'development';
const defaultUserDataPath = app.getPath('userData');
const userDataPath = isDevelopment
    ? path.normalize(`${defaultUserDataPath}-dev`)
    : path.normalize(defaultUserDataPath);

export const THEMES_DIRNAME = 'Themes';
export const themesPath = path.join(userDataPath, THEMES_DIRNAME);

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

let initialized = false;

async function ensureThemesInitialized(): Promise<CustomTheme[]> {
    const backend = await getBackend();
    if (!initialized) {
        initialized = true;
        try {
            const res = await backend.request('customThemesInit', { themesDir: themesPath });
            return res.themes as CustomTheme[];
        } catch (error) {
            initialized = false;
            throw error;
        }
    }
    const res = await backend.request('customThemesGet');
    return res.themes as CustomTheme[];
}

onBackendServiceEvent((event) => {
    if (event.type !== 'customThemesUpdated') return;
    BrowserWindow.getAllWindows().forEach((window) => {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
            window.webContents.send('custom-themes-updated', event.themes);
        }
    });
});

ipcMain.handle('custom-themes-get', async (event) => {
    assertTrustedSender(event);
    try {
        return await ensureThemesInitialized();
    } catch (error) {
        log.error('Failed to get custom themes', error);
        return [];
    }
});

ipcMain.handle('custom-themes-open-folder', async (event) => {
    assertTrustedSender(event);
    await fs.mkdir(themesPath, { recursive: true });
    await shell.openPath(themesPath);
    return true;
});

ipcMain.handle('custom-themes-reload', async (event) => {
    assertTrustedSender(event);
    try {
        await ensureThemesInitialized();
        const backend = await getBackend();
        const res = await backend.request('customThemesReload');
        return res.themes as CustomTheme[];
    } catch (error) {
        log.error('Failed to reload custom themes', error);
        return [];
    }
});

app.whenReady()
    .then(() => ensureThemesInitialized())
    .catch((error) => log.error('Failed to initialize custom themes', error));

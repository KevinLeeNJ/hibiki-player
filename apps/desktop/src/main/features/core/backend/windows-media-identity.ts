import { app, shell } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import log from '/@/main/logger';
import { APP_NAME } from '/@/shared/constants/app-identity';

export const WINDOWS_APP_ID = 'org.feishinlite.player';
export const WINDOWS_APP_NAME = APP_NAME;

let attempted = false;

export function ensureWindowsMediaIdentity(): void {
    if (process.platform !== 'win32' || attempted) return;
    attempted = true;

    try {
        const startMenu = join('Microsoft', 'Windows', 'Start Menu', 'Programs');
        const programs = join(app.getPath('appData'), startMenu);
        const filename = `${WINDOWS_APP_NAME}.lnk`;
        const installed = [
            join(programs, filename),
            ...(process.env.ProgramData
                ? [join(process.env.ProgramData, startMenu, filename)]
                : []),
        ];
        if (installed.some(isApplicationShortcut)) return;

        const shortcut = join(programs, WINDOWS_APP_NAME, filename);
        if (existsSync(shortcut) && !isApplicationShortcut(shortcut)) {
            throw new Error('Start Menu shortcut belongs to another application');
        }

        const appPath = app.getAppPath();
        const resources = app.isPackaged ? dirname(appPath) : appPath;
        const target = app.isPackaged
            ? process.execPath
            : join(appPath, 'node_modules', '.bin', 'electron-vite.cmd');
        mkdirSync(dirname(shortcut), { recursive: true });
        const created = shell.writeShortcutLink(shortcut, 'create', {
            appUserModelId: WINDOWS_APP_ID,
            args: app.isPackaged ? '' : 'dev',
            cwd: app.isPackaged ? dirname(target) : appPath,
            description: WINDOWS_APP_NAME,
            icon: join(resources, 'assets', 'icons', 'icon.ico'),
            iconIndex: 0,
            target,
        });
        if (!created) throw new Error(`Windows could not register the ${APP_NAME} shortcut`);
    } catch (error) {
        log.warn('Windows media app name could not be registered', { error });
    }
}

function isApplicationShortcut(path: string): boolean {
    if (!existsSync(path)) return false;
    try {
        return shell.readShortcutLink(path).appUserModelId === WINDOWS_APP_ID;
    } catch {
        return false;
    }
}

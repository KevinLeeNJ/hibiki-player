import { SetActivity } from '@xhayper/discord-rpc';
import { ipcMain } from 'electron';

import { getBackend } from '/@/main/features/core/backend';
import log from '/@/main/logger';

const createClient = async (clientId?: string) => {
    const backend = await getBackend();
    await backend.request('discordRpcInitialize', { clientId });
};

const isConnected = async (): Promise<boolean> => {
    try {
        const backend = await getBackend();
        const res = await backend.request('discordRpcIsConnected');
        return res.connected;
    } catch {
        return false;
    }
};

const setActivity = (activity: SetActivity) => {
    const startTs =
        activity.startTimestamp instanceof Date
            ? Math.floor(activity.startTimestamp.getTime() / 1000)
            : typeof activity.startTimestamp === 'number'
              ? activity.startTimestamp
              : undefined;
    const endTs =
        activity.endTimestamp instanceof Date
            ? Math.floor(activity.endTimestamp.getTime() / 1000)
            : typeof activity.endTimestamp === 'number'
              ? activity.endTimestamp
              : undefined;
    void getBackend()
        .then((client) =>
            client.request('discordRpcSetActivity', {
                ...activity,
                endTimestamp: endTs,
                startTimestamp: startTs,
            }),
        )
        .catch((error) => log.warn('Discord RPC set activity failed', error));
};

const clearActivity = () => {
    void getBackend()
        .then((client) => client.request('discordRpcClearActivity'))
        .catch((error) => log.warn('Discord RPC clear activity failed', error));
};

const quit = () => {
    void getBackend()
        .then((client) => client.request('discordRpcQuit'))
        .catch((error) => log.error('Discord RPC quit failed', error));
};

ipcMain.handle('discord-rpc-initialize', async (_event, clientId?: string) => {
    try {
        await createClient(clientId);
        log.info('Discord RPC initialized');
    } catch (error) {
        log.error('Discord RPC initialize failed', error);
        throw error;
    }
});

ipcMain.handle('discord-rpc-is-connected', () => isConnected());

ipcMain.handle('discord-rpc-set-activity', (_event, activity: SetActivity) => {
    setActivity(activity);
});

ipcMain.handle('discord-rpc-clear-activity', () => {
    clearActivity();
});

ipcMain.handle('discord-rpc-quit', () => {
    quit();
    log.info('Discord RPC quit');
});

export const discordRpc = {
    clearActivity,
    createClient,
    isConnected,
    quit,
    setActivity,
};

import { app, ipcMain } from 'electron';
import { join } from 'path';

import { getBackend, onBackendServiceEvent } from '/@/main/features/core/backend';
import { store } from '/@/main/features/core/settings';
import { getMainWindow } from '/@/main/index';
import log from '/@/main/logger';
import { QueueSong } from '/@/shared/types/domain-types';
import {
    RemoteAlbumItem,
    RemotePlaylistItem,
    RemoteQueueItem,
    RemoteRadioItem,
    RemoteTrackItem,
    ServerRadioStatus,
} from '/@/shared/types/remote-types';
import { PlayerRepeat, PlayerStatus } from '/@/shared/types/types';

const settings = {
    enabled: false,
    password: '',
    port: 4333,
    username: '',
};

function getStaticDir(): string {
    return app.isPackaged ? join(__dirname, '../remote') : join(__dirname, '../../out/remote');
}

onBackendServiceEvent((event) => {
    if (event.type !== 'remoteHostEvent') return;
    const win = getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    if (event.payload !== undefined) {
        win.webContents.send(event.channel, event.payload);
    } else {
        win.webContents.send(event.channel);
    }
});

async function configureRemote(): Promise<null | string> {
    try {
        const backend = await getBackend();
        const res = await backend.request('remoteConfigure', {
            ...settings,
            ignoreSsl: Boolean(store.get('ignore_ssl')),
            staticDir: getStaticDir(),
        });
        return res.error;
    } catch (error) {
        log.error('Remote server configure failed', error);
        return error instanceof Error ? error.message : String(error);
    }
}

function sendRemote(
    method:
        | 'remoteRespond'
        | 'remoteSetPassword'
        | 'remoteSetPort'
        | 'remoteSetUsername'
        | 'remoteUpdateAccentColor'
        | 'remoteUpdateConfirmQueueChanges'
        | 'remoteUpdateFavorite'
        | 'remoteUpdateQueue'
        | 'remoteUpdateRadioStatus'
        | 'remoteUpdateRating'
        | 'remoteUpdateSong'
        | 'remoteUpdateState',
    params: unknown,
): void {
    void getBackend()
        .then((client) => client.request(method, params))
        .catch(() => {});
}

export const shutdownServer = (closeCode = 4000) => {
    void getBackend()
        .then((client) => client.request('remoteShutdown', { closeCode }))
        .catch(() => {});
};

ipcMain.handle('remote-enable', async (_event, enabled: boolean) => {
    settings.enabled = enabled;
    return configureRemote();
});

ipcMain.handle('remote-client-count', async () => {
    try {
        const backend = await getBackend();
        const res = await backend.request('remoteGetClientCount');
        return Number(res.count ?? 0);
    } catch {
        return 0;
    }
});

ipcMain.handle('remote-port', (_event, port: number) => {
    settings.port = port;
    sendRemote('remoteSetPort', { port });
});

ipcMain.on('remote-password', (_event, password: string) => {
    settings.password = password;
    sendRemote('remoteSetPassword', { password });
});

ipcMain.on('remote-username', (_event, username: string) => {
    settings.username = username;
    sendRemote('remoteSetUsername', { username });
});

ipcMain.handle(
    'remote-settings',
    async (_event, enabled: boolean, port: number, username: string, password: string) => {
        settings.enabled = enabled;
        settings.port = port;
        settings.username = username;
        settings.password = password;
        return configureRemote();
    },
);

ipcMain.on('update-favorite', (_event, favorite: boolean, serverId: string, ids: string[]) => {
    sendRemote('remoteUpdateFavorite', { favorite, ids, serverId });
});

ipcMain.on('update-rating', (_event, rating: number, serverId: string, ids: string[]) => {
    sendRemote('remoteUpdateRating', { ids, rating, serverId });
});

ipcMain.on('update-repeat', (_event, repeat: PlayerRepeat) => {
    sendRemote('remoteUpdateState', { event: 'repeat', field: 'repeat', value: repeat });
});

ipcMain.on('update-shuffle', (_event, shuffle: boolean) => {
    sendRemote('remoteUpdateState', { event: 'shuffle', field: 'shuffle', value: shuffle });
});

ipcMain.on('update-playback', (_event, status: PlayerStatus) => {
    sendRemote('remoteUpdateState', { event: 'playback', field: 'status', value: status });
});

ipcMain.on('update-song', (_event, song: QueueSong | undefined, imageUrl?: null | string) => {
    sendRemote('remoteUpdateSong', { imageUrl: imageUrl ?? null, song: song ?? null });
});

ipcMain.on('update-volume', (_event, volume: number) => {
    sendRemote('remoteUpdateState', { event: 'volume', field: 'volume', value: volume });
});

ipcMain.on('update-position', (_event, position: number) => {
    sendRemote('remoteUpdateState', { event: 'position', field: 'position', value: position });
});

ipcMain.on(
    'respond-tracks',
    (_event, requestId: string, hasMore: boolean, items: RemoteTrackItem[]) => {
        sendRemote('remoteRespond', {
            data: { hasMore, items, requestId },
            event: 'tracks-response',
            requestId,
        });
    },
);

ipcMain.on(
    'respond-albums',
    (_event, requestId: string, hasMore: boolean, items: RemoteAlbumItem[]) => {
        sendRemote('remoteRespond', {
            data: { hasMore, items, requestId },
            event: 'albums-response',
            requestId,
        });
    },
);

ipcMain.on(
    'respond-playlists',
    (_event, requestId: string, hasMore: boolean, items: RemotePlaylistItem[]) => {
        sendRemote('remoteRespond', {
            data: { hasMore, items, requestId },
            event: 'playlists-response',
            requestId,
        });
    },
);

ipcMain.on(
    'respond-radio',
    (_event, requestId: string, hasMore: boolean, items: RemoteRadioItem[]) => {
        sendRemote('remoteRespond', {
            data: { hasMore, items, requestId },
            event: 'radio-response',
            requestId,
        });
    },
);

ipcMain.on('respond-operation', (_event, requestId: string, error?: string) => {
    sendRemote('remoteRespond', {
        data: { error, requestId },
        event: 'operation-ack',
        requestId,
    });
});

ipcMain.on('update-queue', (_event, currentUniqueId: null | string, items?: RemoteQueueItem[]) => {
    sendRemote(
        'remoteUpdateQueue',
        items === undefined ? { currentUniqueId } : { currentUniqueId, items },
    );
});

ipcMain.on('update-radio-status', (_event, status: ServerRadioStatus['data']) => {
    sendRemote('remoteUpdateRadioStatus', status);
});

ipcMain.on('update-confirm-queue-changes-setting', (_event, enabled: boolean) => {
    sendRemote('remoteUpdateConfirmQueueChanges', { enabled });
});

ipcMain.on('update-accent-color', (_event, color: { dark: string; light: string }) => {
    sendRemote('remoteUpdateAccentColor', color);
});

import { ipcMain } from 'electron';

import { getBackend, onBackendServiceEvent } from '/@/main/features/core/backend';
import { getMainWindow, showMainWindow } from '/@/main/index';
import log from '/@/main/logger';
import { QueueSong } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerStatus } from '/@/shared/types/types';

const REPEAT_TO_MPRIS: Record<PlayerRepeat, string> = {
    [PlayerRepeat.ALL]: 'Playlist',
    [PlayerRepeat.NONE]: 'None',
    [PlayerRepeat.ONE]: 'Track',
};

function updateMpris(patch: Record<string, unknown>): void {
    void getBackend()
        .then((client) => client.request('mprisUpdate', patch))
        .catch(() => {});
}

onBackendServiceEvent((event) => {
    if (event.type !== 'mprisAction') return;
    const action = event.action as Record<string, unknown>;
    const win = getMainWindow();
    switch (action.action) {
        case 'next':
            win?.webContents.send('renderer-player-next');
            break;
        case 'pause':
            win?.webContents.send('renderer-player-pause');
            break;
        case 'play':
            win?.webContents.send('renderer-player-play');
            break;
        case 'playPause':
            win?.webContents.send('renderer-player-play-pause');
            break;
        case 'position':
            win?.webContents.send('request-position', { position: action.position });
            break;
        case 'previous':
            win?.webContents.send('renderer-player-previous');
            break;
        case 'quit':
            process.exit();
            break;
        case 'raise':
            showMainWindow();
            break;
        case 'repeat':
            win?.webContents.send('mpris-request-toggle-repeat', { repeat: action.repeat });
            break;
        case 'seek':
            win?.webContents.send('request-seek', { offset: action.offset });
            break;
        case 'shuffle':
            win?.webContents.send('mpris-request-toggle-shuffle', { shuffle: action.shuffle });
            break;
        case 'stop':
            win?.webContents.send('renderer-player-stop');
            break;
        case 'volume':
            win?.webContents.send('request-volume', { volume: action.volume });
            break;
    }
});

void getBackend()
    .then((client) => client.request('mprisInit'))
    .catch((err) => log.warn('Rust MPRIS init failed', err));

ipcMain.on('update-position', (_event, arg: number) => updateMpris({ positionSec: arg }));
ipcMain.on('update-seek', (_event, arg: number) => updateMpris({ seekSec: arg }));
ipcMain.on('update-volume', (_event, volume: number) => updateMpris({ volume: Number(volume) }));
ipcMain.on('update-playback', (_event, status: PlayerStatus) =>
    updateMpris({
        playbackStatus:
            status === PlayerStatus.PLAYING
                ? 'Playing'
                : status === PlayerStatus.STOPPED
                  ? 'Stopped'
                  : 'Paused',
    }),
);
ipcMain.on('update-repeat', (_event, arg: PlayerRepeat) =>
    updateMpris({ repeat: REPEAT_TO_MPRIS[arg] }),
);
ipcMain.on('update-shuffle', (_event, shuffle: boolean) => updateMpris({ shuffle }));
ipcMain.on('update-lyrics', (_event, lyrics: string) => updateMpris({ lyrics }));
ipcMain.on(
    'update-song',
    (_event, song: QueueSong | undefined, imageUrl: null | string | undefined) => {
        updateMpris({ imageUrl: imageUrl ?? null, song: song ?? null });
    },
);

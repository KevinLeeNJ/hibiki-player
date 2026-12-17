import { ipcMain } from 'electron';

import { getBackend, onBackendServiceEvent } from '/@/main/features/core/backend';
import { getMainWindow } from '/@/main/index';

export interface SpeakerProperties {
    bass: number;
    crossfade: boolean;
    ledState: boolean;
    loudness: boolean;
    touchControls: boolean;
    treble: number;
}

onBackendServiceEvent((event) => {
    if (event.type !== 'dlnaHostEvent') return;
    const win = getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    if (event.payload !== undefined) {
        win.webContents.send(event.channel, event.payload);
    } else {
        win.webContents.send(event.channel);
    }
});

function fireDlna(
    method:
        | 'dlnaClearNext'
        | 'dlnaGroupMemberMute'
        | 'dlnaGroupMemberVolume'
        | 'dlnaMute'
        | 'dlnaPause'
        | 'dlnaPlay'
        | 'dlnaPlayUrl'
        | 'dlnaSeek'
        | 'dlnaSetNextUrl'
        | 'dlnaSetRadioMode'
        | 'dlnaSetSpeakerProperty'
        | 'dlnaStop'
        | 'dlnaVolume',
    params?: unknown,
): void {
    void getBackend()
        .then((client) => client.request(method, params, 20_000))
        .catch(() => {});
}

ipcMain.handle('dlna-discover', async () => {
    const backend = await getBackend();
    return (await backend.request('dlnaDiscover', undefined, 15_000)).data;
});

ipcMain.handle('dlna-connect', async (_event, device: unknown) => {
    const backend = await getBackend();
    return (await backend.request('dlnaConnect', device, 20_000)).data;
});

ipcMain.handle('dlna-disconnect', async () => {
    const backend = await getBackend();
    return (await backend.request('dlnaDisconnect')).data;
});

ipcMain.handle('dlna-disconnect-passive', async () => {
    const backend = await getBackend();
    return (await backend.request('dlnaDisconnectPassive')).data;
});

ipcMain.handle('dlna-group-add-member', async (_event, device: unknown) => {
    const backend = await getBackend();
    return (await backend.request('dlnaGroupAddMember', device, 20_000)).data;
});

ipcMain.handle('dlna-group-remove-member', async (_event, deviceId: string) => {
    const backend = await getBackend();
    return (await backend.request('dlnaGroupRemoveMember', { deviceId }, 20_000)).data;
});

ipcMain.on('dlna-group-member-volume', (_event, data: { deviceId: string; volume: number }) => {
    fireDlna('dlnaGroupMemberVolume', data);
});

ipcMain.on('dlna-group-member-mute', (_event, data: { deviceId: string; muted: boolean }) => {
    fireDlna('dlnaGroupMemberMute', data);
});

ipcMain.handle('dlna-group-get-state', async () => {
    const backend = await getBackend();
    return (await backend.request('dlnaGroupGetState')).data;
});

ipcMain.on('dlna-set-radio-mode', (_event, enabled: boolean) => {
    fireDlna('dlnaSetRadioMode', { enabled });
});

ipcMain.on('dlna-play-url', (_event, data: Record<string, unknown>) => {
    fireDlna('dlnaPlayUrl', data);
});

ipcMain.on('dlna-set-next-url', (_event, data: Record<string, unknown>) => {
    fireDlna('dlnaSetNextUrl', data);
});

ipcMain.on('dlna-play', () => fireDlna('dlnaPlay'));
ipcMain.on('dlna-pause', () => fireDlna('dlnaPause'));
ipcMain.on('dlna-clear-next', () => fireDlna('dlnaClearNext'));
ipcMain.on('dlna-stop', () => fireDlna('dlnaStop'));
ipcMain.on('dlna-seek', (_event, seconds: number) => fireDlna('dlnaSeek', { seconds }));
ipcMain.on('dlna-volume', (_event, volume: number) => fireDlna('dlnaVolume', { volume }));
ipcMain.on('dlna-mute', (_event, muted: boolean) => fireDlna('dlnaMute', { muted }));

ipcMain.handle('dlna-get-position', async () => {
    const backend = await getBackend();
    return (await backend.request('dlnaGetPosition')).data;
});

ipcMain.handle('dlna-get-speaker-properties', async (_event, deviceId: string) => {
    const backend = await getBackend();
    return (await backend.request('dlnaGetSpeakerProperties', { deviceId }, 20_000)).data;
});

ipcMain.on(
    'dlna-set-speaker-property',
    (
        _event,
        data: { deviceId: string; property: keyof SpeakerProperties; value: boolean | number },
    ) => {
        fireDlna('dlnaSetSpeakerProperty', data);
    },
);

// Speed-proxy handlers remain safe no-ops when speed transcoding is unused.
ipcMain.handle('dlna-prepare-speed-file', async () => null);
ipcMain.handle('dlna-check-speed-file', async () => null);
ipcMain.handle('dlna-create-speed-proxy', async () => null);
ipcMain.on('dlna-cancel-speed-file', () => {});
ipcMain.on('dlna-destroy-speed-proxy', () => {});

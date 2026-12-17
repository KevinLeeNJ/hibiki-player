import { ipcMain } from 'electron';

import { getBackend } from '/@/main/features/core/backend';
import log from '/@/main/logger';

ipcMain.on('autodiscover-ping', (ev) => {
    if (ev.ports.length === 0) throw new Error('Expected a port to stream autodiscovery results');
    const port = ev.ports[0];

    void getBackend()
        .then((client) => client.request('autodiscover', { timeoutMs: 3000 }))
        .then((res) => {
            for (const server of res.servers) {
                port.postMessage(server);
            }
        })
        .catch((err) => log.error('Autodiscover failed', err))
        .finally(() => port.close());
});

import { app, ipcMain } from 'electron';
import { join } from 'node:path';
import { z } from 'zod';

import { LocalStore } from './local-store';

import { getBackend } from '/@/main/features/core/backend';
import { assertTrustedSender } from '/@/main/features/core/backend/trusted-sender';
import { WAVEFORM_CHANNEL } from '/@/shared/backend/constants';

// Resolve lazily: development redirects userData after this module is imported.
export const localStore = new LocalStore(getBackend, () =>
    join(app.getPath('userData'), 'local-store.sqlite3'),
);

const waveformCommandSchema = z.discriminatedUnion('method', [
    z.object({ cacheKey: z.string().min(1).max(512), method: z.literal('get') }).strict(),
    z
        .object({
            cacheKey: z.string().min(1).max(512),
            method: z.literal('put'),
            peaks: z.array(z.number().int().min(0).max(255)).length(256),
        })
        .strict(),
]);

ipcMain.handle(WAVEFORM_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const command = waveformCommandSchema.parse(input);
    if (command.method === 'get') {
        return localStore.getWaveformPeaks(command.cacheKey);
    }
    return localStore.putWaveformPeaks(command.cacheKey, command.peaks);
});

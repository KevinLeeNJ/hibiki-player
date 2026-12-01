import { ipcMain } from 'electron';

import { registerNativeJapaneseLyrics } from './furigana';
import { runLyricsCommand } from './service';

import { getBackend } from '/@/main/features/core/backend';
import { assertTrustedSender } from '/@/main/features/core/backend/trusted-sender';
import { LYRICS_CHANNEL } from '/@/shared/backend/constants';
import { lyricsCommandSchema } from '/@/shared/backend/lyrics';

if (process.platform === 'darwin') {
    registerNativeJapaneseLyrics(async (op, text) => {
        const backend = await getBackend();
        const response = await backend.request('japaneseLyrics', { op, text });
        if (response.method !== 'japaneseLyrics') {
            return { result: null, supported: false };
        }
        return { result: response.result, supported: response.supported };
    });
}

ipcMain.handle(LYRICS_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return runLyricsCommand(lyricsCommandSchema.parse(input));
});

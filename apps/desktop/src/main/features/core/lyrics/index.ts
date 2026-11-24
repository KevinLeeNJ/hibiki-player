import { ipcMain } from 'electron';

import { runLyricsCommand } from './service';

import { assertTrustedSender } from '/@/main/features/core/backend/trusted-sender';
import { LYRICS_CHANNEL } from '/@/shared/backend/constants';
import { lyricsCommandSchema } from '/@/shared/backend/lyrics';

ipcMain.handle(LYRICS_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return runLyricsCommand(lyricsCommandSchema.parse(input));
});

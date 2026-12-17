import { ipcRenderer } from 'electron';

import { LYRICS_CHANNEL } from '/@/shared/backend/constants';
import { LyricsBridge, LyricsCommand } from '/@/shared/backend/lyrics';

const invoke = (command: LyricsCommand) => ipcRenderer.invoke(LYRICS_CHANNEL, command);

export const lyrics: LyricsBridge = {
    cascadeWordLevelLyrics: (fallbacks, options, scope, song) =>
        invoke({ fallbacks, method: 'cascadeWordLevelLyrics', options, scope, song }),
    clearLyricsCache: () => invoke({ method: 'clearLyricsCache' }),
    convertFurigana: (text) => invoke({ method: 'convertFurigana', text }),
    convertFuriganaFragment: (text) => invoke({ method: 'convertFuriganaFragment', text }),
    convertRomaji: (text) => invoke({ method: 'convertRomaji', text }),
    convertRomajiTokens: (text) => invoke({ method: 'convertRomajiTokens', text }),
    getLyricsBinding: (scope) => invoke({ method: 'getLyricsBinding', scope }),
    getRemoteLyricsByRemoteId: (query, options) =>
        invoke({ method: 'getRemoteLyricsByRemoteId', options, query }),
    getRemoteLyricsBySong: (song, options, scope) =>
        invoke({ method: 'getRemoteLyricsBySong', options, scope, song }),
    listLyricsBindings: () => invoke({ method: 'listLyricsBindings' }),
    parseLyricsTextTokens: (text) => invoke({ method: 'parseLyricsTextTokens', text }),
    searchRemoteLyrics: (params, sources) =>
        invoke({ method: 'searchRemoteLyrics', params, sources }),
    setLyricsBinding: (scope, binding) => invoke({ binding, method: 'setLyricsBinding', scope }),
};

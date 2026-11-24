import { clearAllCache } from './cache';
import {
    convertFurigana,
    convertFuriganaFragment,
    convertRomaji,
    convertRomajiTokens,
    parseLyricsTextTokens,
} from './furigana';
import {
    cascadeWordLevelLyrics,
    getRemoteLyrics,
    getRemoteLyricsById,
    searchRemoteLyrics,
} from './orchestrate';

import { localStore } from '/@/main/features/core/storage';
import { LyricsCommand } from '/@/shared/backend/lyrics';

/** Run one validated lyrics command. Transport and caller checks stay with the host. */
export function runLyricsCommand(command: LyricsCommand): Promise<unknown> {
    switch (command.method) {
        case 'cascadeWordLevelLyrics':
            return cascadeWordLevelLyrics(
                command.fallbacks,
                command.options,
                command.scope,
                command.song,
            );
        case 'clearLyricsCache':
            return clearAllCache();
        case 'convertFurigana':
            return convertFurigana(command.text);
        case 'convertFuriganaFragment':
            return convertFuriganaFragment(command.text);
        case 'convertRomaji':
            return convertRomaji(command.text);
        case 'convertRomajiTokens':
            return convertRomajiTokens(command.text);
        case 'getLyricsBinding':
            return localStore.getLyricsBinding(command.scope);
        case 'getRemoteLyricsByRemoteId':
            return getRemoteLyricsById(command.query, command.options);
        case 'getRemoteLyricsBySong':
            return getRemoteLyrics(command.song, command.options, command.scope);
        case 'listLyricsBindings':
            return localStore.listLyricsBindings();
        case 'parseLyricsTextTokens':
            return parseLyricsTextTokens(command.text);
        case 'searchRemoteLyrics':
            return searchRemoteLyrics(command.params, command.sources);
        case 'setLyricsBinding':
            return localStore.setLyricsBinding(command.scope, command.binding);
    }
}

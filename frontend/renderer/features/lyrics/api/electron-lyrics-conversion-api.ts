import type { LyricsBridge } from '/@/shared/backend/lyrics';

import { getDesktopBridge } from '/@/renderer/platform/runtime';

function getLyricsBridge(): LyricsBridge {
    const lyrics = getDesktopBridge()?.hostBridge?.lyrics;
    if (!lyrics) {
        throw new Error('Desktop lyrics bridge is unavailable');
    }
    return lyrics;
}

export const convertFurigana: LyricsBridge['convertFurigana'] = (text) =>
    getLyricsBridge().convertFurigana(text);

export const convertFuriganaFragment: LyricsBridge['convertFuriganaFragment'] = (text) =>
    getLyricsBridge().convertFuriganaFragment(text);

export const convertRomaji: LyricsBridge['convertRomaji'] = (text) =>
    getLyricsBridge().convertRomaji(text);

export const convertRomajiTokens: LyricsBridge['convertRomajiTokens'] = (text) =>
    getLyricsBridge().convertRomajiTokens(text);

export const parseLyricsTextTokens: LyricsBridge['parseLyricsTextTokens'] = (text) =>
    getLyricsBridge().parseLyricsTextTokens(text);

import { getLyricLineText } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { LyricsResponse } from '/@/shared/types/domain-types';

export type LyricsLanguage = 'ja' | 'ko' | 'zh-Hans';

// Chinese lyrics occasionally borrow a single kana such as "の".
const MIN_SCRIPT_SHARE = 0.1;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** Pick the language whose Han glyph design fits the lyrics, or none for text without CJK. */
export const getLyricsLanguage = (lyrics: LyricsResponse): LyricsLanguage | undefined => {
    const text =
        typeof lyrics === 'string' ? lyrics : lyrics.map((line) => getLyricLineText(line)).join('');
    const kana = count(text, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
    const hangul = count(text, /\p{Script=Hangul}/gu);
    const total = kana + hangul + count(text, /\p{Script=Han}/gu);
    if (total === 0) return undefined;
    if (kana / total >= MIN_SCRIPT_SHARE && kana >= hangul) return 'ja';
    if (hangul / total >= MIN_SCRIPT_SHARE) return 'ko';
    return 'zh-Hans';
};

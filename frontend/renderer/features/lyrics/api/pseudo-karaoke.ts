import type { LyricWord } from '@applemusic-like-lyrics/core';

import { rubyTextToWords } from '/@/renderer/features/lyrics/api/amll-ruby';

// CJK / Hangul / Kana code points split cleanly per character; Latin/numeric words stay grouped.
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// Cap synthetic sweep duration so a short line before a long instrumental gap or
// at the end of a track never crawls across the screen.
const MIN_EFFECTIVE_DURATION_MS = 1200;
const MS_PER_UNIT = 380;

/**
 * Distributes line duration evenly across tokenized characters/words for a
 * smooth pseudo-karaoke sweep when true word-level timestamps are unavailable.
 */
export function buildPseudoKaraokeWords(text: string, startMs: number, endMs: number): LyricWord[] {
    const rawDuration = Math.max(0, endMs - startMs);
    const tokens = tokenizePseudoKaraokeLine(text);
    if (tokens.length <= 1 || rawDuration <= 0) {
        return rubyTextToWords({ endMs, startMs, text });
    }

    // Weight tokens by visible character length (CJK = 1 unit, short Latin = 1, longer word scales gently).
    const weights = tokens.map((token) => {
        const trimmed = token.trim();
        if (!trimmed) return 0.5;
        if (CJK_CHAR_RE.test(trimmed)) return 1;
        return Math.min(2.5, Math.max(0.8, trimmed.length * 0.35));
    });
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);
    const maxDuration = Math.max(MIN_EFFECTIVE_DURATION_MS, totalWeight * MS_PER_UNIT);
    const effectiveDuration = Math.min(rawDuration, maxDuration);

    const words: LyricWord[] = [];
    let cursor = startMs;
    let accumulated = 0;

    for (let i = 0; i < tokens.length; i += 1) {
        accumulated += weights[i];
        const isLast = i === tokens.length - 1;
        const wordEnd = isLast
            ? startMs + effectiveDuration
            : Math.round(startMs + (accumulated / totalWeight) * effectiveDuration);
        words.push({
            endTime: Math.max(cursor, wordEnd),
            startTime: cursor,
            word: tokens[i],
        });
        cursor = Math.max(cursor, wordEnd);
    }

    return words;
}

/**
 * Splits a plain line into display tokens keeping trailing spaces attached to
 * each token so AMLL renders spacing identically to the original lyric string.
 */
export function tokenizePseudoKaraokeLine(text: string): string[] {
    if (!text) return [];
    const tokens: string[] = [];
    const chars = Array.from(text);
    let i = 0;

    while (i < chars.length) {
        const ch = chars[i];
        if (/\s/.test(ch)) {
            if (tokens.length > 0) {
                tokens[tokens.length - 1] += ch;
            } else {
                tokens.push(ch);
            }
            i += 1;
            continue;
        }

        if (CJK_CHAR_RE.test(ch)) {
            let token = ch;
            i += 1;
            while (i < chars.length && /\s/.test(chars[i])) {
                token += chars[i];
                i += 1;
            }
            tokens.push(token);
            continue;
        }

        // Accumulate non-whitespace, non-CJK run (English/numeric/punctuation word).
        let token = '';
        while (i < chars.length && !/\s/.test(chars[i]) && !CJK_CHAR_RE.test(chars[i])) {
            token += chars[i];
            i += 1;
        }
        while (i < chars.length && /\s/.test(chars[i])) {
            token += chars[i];
            i += 1;
        }
        if (token) tokens.push(token);
    }

    return tokens;
}

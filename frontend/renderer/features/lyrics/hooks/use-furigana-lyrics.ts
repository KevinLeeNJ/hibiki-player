import { useQuery } from '@tanstack/react-query';

import * as lyricsApi from '/@/lyrics-conversion-api';
import {
    alignFuriganaToWordCues,
    alignRomajiTokensToWordCues,
} from '/@/renderer/features/lyrics/api/lyric-conversion';
import { normalizeLyrics, normalizeLyricsLine } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { LyricTextToken, RomajiToken } from '/@/shared/lyrics/text-token';
import { LyricsResponse, SyncedCueLine, SynchronizedLyrics } from '/@/shared/types/domain-types';

const FNV_OFFSET_BASIS = 2166136261;
const FNV_PRIME = 16777619;
const arrayTokenCache = new WeakMap<object, string>();

const hashUpdate = (hash: number, value: string): number => {
    let next = hash;
    for (let i = 0; i < value.length; i += 1) {
        next ^= value.charCodeAt(i);
        next = Math.imul(next, FNV_PRIME);
    }
    return next;
};

/**
 * Produces a stable, O(1)-cached React Query key token for lyrics payloads so
 * disabled/repeated renders avoid serializing full word-cue arrays with JSON.stringify.
 */
export function getLyricsQueryKeyToken(lyrics: LyricsResponse | null | undefined): null | string {
    if (!lyrics) {
        return null;
    }

    if (typeof lyrics === 'string') {
        const hash = hashUpdate(FNV_OFFSET_BASIS, lyrics) >>> 0;
        return `str:${lyrics.length}:${hash.toString(36)}`;
    }

    if (!Array.isArray(lyrics)) {
        return null;
    }

    const cached = arrayTokenCache.get(lyrics);
    if (cached !== undefined) {
        return cached;
    }

    let hash = FNV_OFFSET_BASIS;
    for (const rawLine of lyrics) {
        const line = normalizeLyricsLine(rawLine);
        hash = hashUpdate(hash, `${line.startMs}|${line.text}|`);
        if (line.cueLines?.length) {
            hash = hashUpdate(hash, `c${line.cueLines.length}:`);
            for (const cueLine of line.cueLines) {
                hash = hashUpdate(
                    hash,
                    `${cueLine.startMs}-${cueLine.endMs}:${cueLine.words.length}:${cueLine.value}|`,
                );
            }
        }
    }

    const token = `sync:${lyrics.length}:${(hash >>> 0).toString(36)}`;
    arrayTokenCache.set(lyrics, token);
    return token;
}

const CONVERSION_CONCURRENCY = 6;

async function mapWithConcurrency<T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (nextIndex < items.length) {
            const index = nextIndex;
            nextIndex += 1;
            results[index] = await worker(items[index], index);
        }
    });
    await Promise.all(workers);
    return results;
}

function memoizeConverter<T>(convert: (text: string) => Promise<T>): (text: string) => Promise<T> {
    const cache = new Map<string, Promise<T>>();
    return (text: string) => {
        let pending = cache.get(text);
        if (!pending) {
            pending = convert(text);
            cache.set(text, pending);
        }
        return pending;
    };
}

const convertSyncedLyricsFurigana = async (
    lyrics: SynchronizedLyrics,
): Promise<SynchronizedLyrics> => {
    const convertLine = memoizeConverter((text: string) => lyricsApi.convertFurigana(text));
    const convertFrag = memoizeConverter((text: string) => lyricsApi.convertFuriganaFragment(text));
    const parseTokens = memoizeConverter(
        (text: string) => lyricsApi.parseLyricsTextTokens(text) as Promise<LyricTextToken[]>,
    );

    return mapWithConcurrency(normalizeLyrics(lyrics), CONVERSION_CONCURRENCY, async (line) => ({
        ...line,
        cueLines: line.cueLines
            ? await mapWithConcurrency(line.cueLines, CONVERSION_CONCURRENCY, async (cueLine) => {
                  const tokens = await parseTokens(cueLine.value);
                  const alignedWords = cueLine.words.length
                      ? await alignFuriganaToWordCues(
                            cueLine.value,
                            cueLine.words,
                            tokens,
                            convertFrag,
                        )
                      : cueLine.words;
                  return {
                      ...cueLine,
                      value: await convertLine(cueLine.value),
                      words: alignedWords ?? cueLine.words,
                  };
              })
            : undefined,
        text: await convertLine(line.text),
    }));
};

const convertSyncedLyricsRomaji = async (
    lyrics: SynchronizedLyrics,
    convert: (text: string) => Promise<string>,
): Promise<SynchronizedLyrics> => {
    const cachedConvert = memoizeConverter(convert);
    return mapWithConcurrency(normalizeLyrics(lyrics), CONVERSION_CONCURRENCY, async (line) => ({
        ...line,
        cueLines: line.cueLines
            ? await mapWithConcurrency(line.cueLines, CONVERSION_CONCURRENCY, async (cueLine) => ({
                  ...cueLine,
                  value: await cachedConvert(cueLine.value),
                  words: await mapWithConcurrency(
                      cueLine.words,
                      CONVERSION_CONCURRENCY,
                      async (word) => ({
                          ...word,
                          text: await cachedConvert(word.text),
                      }),
                  ),
              }))
            : undefined,
        text: await cachedConvert(line.text),
    }));
};

export const useFuriganaLyrics = (lyrics: LyricsResponse | null | undefined, enabled: boolean) => {
    const lyricsKeyToken = getLyricsQueryKeyToken(lyrics);
    return useQuery({
        enabled: enabled && !!lyrics,
        gcTime: 1000 * 60 * 10,
        queryFn: async () => {
            if (!lyrics || !enabled) return lyrics;

            if (typeof lyrics === 'string') {
                return await lyricsApi.convertFurigana(lyrics);
            }

            if (Array.isArray(lyrics)) {
                return convertSyncedLyricsFurigana(lyrics);
            }

            return lyrics;
        },
        queryKey: ['furigana', lyricsKeyToken],
        staleTime: Infinity,
    });
};

export const useRomajiLyrics = (lyrics: LyricsResponse | null | undefined, enabled: boolean) => {
    const lyricsKeyToken = getLyricsQueryKeyToken(lyrics);
    return useQuery({
        enabled: enabled && !!lyrics,
        gcTime: 1000 * 60 * 10,
        queryFn: async () => {
            if (!lyrics || !enabled) return lyrics;

            if (typeof lyrics === 'string') {
                return await lyricsApi.convertRomaji(lyrics);
            }

            if (Array.isArray(lyrics)) {
                return convertSyncedLyricsRomaji(lyrics, (text) => lyricsApi.convertRomaji(text));
            }

            return lyrics;
        },
        queryKey: ['romaji', lyricsKeyToken],
        staleTime: Infinity,
    });
};

export type SyncedRomajiLyrics = ((null | SyncedCueLine)[] | null)[];

const buildSyncedRomajiLine = async (
    cueLines: SyncedCueLine[],
): Promise<(null | SyncedCueLine)[]> => {
    const romajiCueLines: (null | SyncedCueLine)[] = [];

    for (const cueLine of cueLines) {
        if (!cueLine.words.length) {
            romajiCueLines.push(null);
            continue;
        }

        const tokens = (await lyricsApi.convertRomajiTokens(cueLine.value)) as RomajiToken[];
        if (!tokens.length) {
            romajiCueLines.push(null);
            continue;
        }

        const alignedWords = alignRomajiTokensToWordCues(cueLine.value, cueLine.words, tokens);

        if (!alignedWords) {
            romajiCueLines.push(null);
            continue;
        }

        romajiCueLines.push({
            ...cueLine,
            words: alignedWords,
        });
    }

    return romajiCueLines;
};

export const useSyncedRomajiLyrics = (
    lyrics: null | SynchronizedLyrics | undefined,
    enabled: boolean,
) => {
    const lyricsKeyToken = getLyricsQueryKeyToken(lyrics);
    return useQuery({
        enabled: enabled && !!lyrics,
        gcTime: 1000 * 60 * 10,
        queryFn: async (): Promise<null | SyncedRomajiLyrics> => {
            if (!lyrics || !enabled) {
                return null;
            }

            const result: SyncedRomajiLyrics = [];

            for (const line of lyrics) {
                if (
                    !line.cueLines?.length ||
                    !line.cueLines.some((cueLine) => cueLine.words.length)
                ) {
                    result.push(null);
                    continue;
                }

                const romajiCueLines = await buildSyncedRomajiLine(line.cueLines);
                result.push(romajiCueLines.some((entry) => entry !== null) ? romajiCueLines : null);
            }

            return result;
        },
        queryKey: ['romaji-synced', lyricsKeyToken],
        staleTime: Infinity,
    });
};

import md5 from 'md5';
import { z } from 'zod';

import { localStore } from '/@/main/features/core/storage';
import log from '/@/main/logger';
import {
    InternetProviderLyricSearchResponse,
    LyricsFetchOptions,
    LyricsScope,
    ProviderLyricsResult,
} from '/@/shared/types/domain-types';

/** A cached auto-fetch outcome. `result === null` is a short-lived negative entry. */
export interface LyricsCacheEntry {
    /** Consecutive cascade attempts that found no word-level version; > threshold stops retrying. */
    cascadeFailures?: number;
    contentHash: string;
    expiresAt: number;
    /** Ranked cascade candidates kept so a non-word-level result can retry without re-searching. */
    fallbacks?: InternetProviderLyricSearchResponse[];
    fetchedAt: number;
    /** Overlay flags used when stored; absent means not fetched. */
    overlays?: { romanization: boolean; translation: boolean };
    result: null | ProviderLyricsResult;
}

type Payload = Pick<LyricsCacheEntry, 'contentHash' | 'fallbacks' | 'overlays' | 'result'>;

const POSITIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 5 * 60 * 1000;
// Raise when parsers change, so results of an older parser are fetched again.
const PARSER_VERSION = 1;

const payloadSchema = z.object({
    contentHash: z.string(),
    parserVersion: z.literal(PARSER_VERSION),
    result: z
        .object({ lyrics: z.object({}).passthrough() })
        .passthrough()
        .nullable(),
});

const contentHashOf = (result: ProviderLyricsResult): string =>
    md5(JSON.stringify(result.lyrics.lyrics));

// Playback and lyrics must keep working without the cache, so failures only cost a refetch.
const bestEffort = async <T>(action: string, run: () => Promise<T>): Promise<null | T> => {
    try {
        return await run();
    } catch (error) {
        log.warn('Lyrics cache unavailable', { action, error });
        return null;
    }
};

const put = (scope: LyricsScope, payload: Payload, ttl: number) => {
    const fetchedAt = Date.now();
    return bestEffort('write', () =>
        localStore.putLyricsCache(scope, {
            cascadeFailures: 0,
            expiresAt: fetchedAt + ttl,
            fetchedAt,
            payload: { ...payload, parserVersion: PARSER_VERSION },
        }),
    );
};

/** Read a non-expired entry, or null when absent, expired or written by another parser. */
export const readCache = async (scope: LyricsScope): Promise<LyricsCacheEntry | null> => {
    const record = await bestEffort('read', () => localStore.getLyricsCache(scope));
    if (!record || !payloadSchema.safeParse(record.payload).success) {
        return null;
    }
    const { cascadeFailures, expiresAt, fetchedAt } = record;
    const { contentHash, fallbacks, overlays, result } = record.payload as Payload;
    return { cascadeFailures, contentHash, expiresAt, fallbacks, fetchedAt, overlays, result };
};

export const writeCache = async (
    scope: LyricsScope,
    result: ProviderLyricsResult,
    fallbacks: InternetProviderLyricSearchResponse[] = [],
    options?: LyricsFetchOptions,
): Promise<void> => {
    const overlays = {
        romanization: !!options?.fetchRomanization,
        translation: !!options?.fetchTranslation,
    };
    const contentHash = contentHashOf(result);
    await put(scope, { contentHash, fallbacks, overlays, result }, POSITIVE_TTL_MS);
};

/** Record a failed/empty fetch so repeated playback does not re-hit the network. */
export const writeNegativeCache = async (scope: LyricsScope): Promise<void> => {
    await put(scope, { contentHash: '', result: null }, NEGATIVE_TTL_MS);
};

/** Count one exhausted cascade (no word-level found) so retrying eventually stops. */
export const recordCascadeFailure = async (scope: LyricsScope): Promise<void> => {
    await bestEffort('count', () => localStore.recordCascadeFailure(scope));
};

/** Clear every lyrics entry (positive and negative), resetting all cascade failure counts. */
export const clearAllCache = (): Promise<void> => localStore.clearLyricsCache();

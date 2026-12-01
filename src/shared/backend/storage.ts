import { z } from 'zod';

const id = z.string().max(512);

export const lyricsScopeSchema = z
    .object({
        accountId: id,
        mediaVersion: id,
        serverId: id.min(1),
        songId: id.min(1),
    })
    .strict();

/** `payload` is owned by the lyrics service; storage only tracks its lifetime. */
export const lyricsCacheRecordSchema = z
    .object({
        cascadeFailures: z.number().int().nonnegative(),
        expiresAt: z.number().int(),
        fetchedAt: z.number().int(),
        payload: z.unknown(),
    })
    .strict();

export const lyricsSelectionSchema = z
    .object({
        artist: z.string(),
        id: z.string().min(1),
        matchConfidence: z.number().optional(),
        name: z.string(),
        offsetMs: z.number().nullish(),
        remote: z.boolean(),
        remoteId: z.string().optional(),
        source: z.string().min(1),
        sourceFormat: z.enum(['krc', 'lrc', 'qrc', 'text', 'yrc']).optional(),
        timingGranularity: z.enum(['line', 'word']).optional(),
    })
    .strip();

export const lyricsBindingSchema = z
    .object({
        offsetMs: z.number().finite().nullable(),
        selection: lyricsSelectionSchema.nullable(),
    })
    .strict();

export const lyricsBindingRecordSchema = z
    .object({ binding: lyricsBindingSchema, scope: lyricsScopeSchema })
    .strict();

export const storageResultSchemas = [
    z.object({ method: z.literal('storeOpen') }).strict(),
    z
        .object({
            entry: lyricsCacheRecordSchema.nullable(),
            method: z.literal('lyricsCacheGet'),
        })
        .strict(),
    z.object({ method: z.literal('lyricsCachePut') }).strict(),
    z.object({ method: z.literal('lyricsCacheFail') }).strict(),
    z.object({ method: z.literal('lyricsCacheClear') }).strict(),
    z
        .object({
            binding: lyricsBindingSchema.nullable(),
            method: z.literal('lyricsBindingGet'),
        })
        .strict(),
    z.object({ method: z.literal('lyricsBindingPut') }).strict(),
    z
        .object({
            bindings: z.array(lyricsBindingRecordSchema).max(100),
            method: z.literal('lyricsBindingList'),
        })
        .strict(),
    z
        .object({
            method: z.literal('waveformGet'),
            peaks: z.array(z.number().int().min(0).max(255)).length(256).nullable(),
        })
        .strict(),
    z.object({ method: z.literal('waveformPut') }).strict(),
] as const;

export type LyricsBinding = z.infer<typeof lyricsBindingSchema>;
export type LyricsBindingRecord = z.infer<typeof lyricsBindingRecordSchema>;
export type LyricsCacheRecord = z.infer<typeof lyricsCacheRecordSchema>;

import { z } from 'zod';

import {
    LyricsBinding,
    LyricsBindingRecord,
    lyricsBindingSchema,
    lyricsScopeSchema,
} from './storage';

import { LyricTextToken, RomajiToken } from '/@/shared/lyrics/text-token';
import {
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    LyricsFetchOptions,
    LyricSource,
    LyricsScope,
    LyricsSongMetadata,
    ProviderLyricsResult,
    RemoteLyricsAutoResult,
} from '/@/shared/types/domain-types';

const text = z.string().max(4096);
const lyricsText = z.string().max(1024 * 1024);
const source = z.nativeEnum(LyricSource);
const sources = z.array(source).max(16);

const optionsSchema = z
    .object({
        fetchRomanization: z.boolean(),
        fetchTranslation: z.boolean(),
        ignoreTitleTranslation: z.boolean(),
        sources,
    })
    .strict();

// Providers receive matching metadata only, never library addresses or credentials.
const songSchema = z
    .object({
        album: text.nullable(),
        albumArtistName: text,
        artistName: text,
        artists: z.array(z.object({ name: text }).strict()).max(64),
        duration: z.number().nonnegative(),
        name: text,
    })
    .strict();

const candidateSchema = z
    .object({
        aliases: z.array(text).max(16).optional(),
        artist: text,
        duration: z.number().optional(),
        id: text,
        isSync: z.boolean().nullable(),
        name: text,
        score: z.number().optional(),
        source,
    })
    .strip();

const searchSchema = z
    .object({
        album: text.optional(),
        artist: text.optional(),
        duration: z.number().optional(),
        name: text.optional(),
    })
    .strict();

const conversion = <M extends string>(method: M) =>
    z.object({ method: z.literal(method), text: lyricsText }).strict();

export const lyricsCommandSchema = z.discriminatedUnion('method', [
    z
        .object({
            method: z.literal('getRemoteLyricsBySong'),
            options: optionsSchema,
            scope: lyricsScopeSchema,
            song: songSchema,
        })
        .strict(),
    z
        .object({
            fallbacks: z.array(candidateSchema).max(64),
            method: z.literal('cascadeWordLevelLyrics'),
            options: optionsSchema,
            scope: lyricsScopeSchema,
            song: songSchema,
        })
        .strict(),
    z
        .object({
            method: z.literal('getRemoteLyricsByRemoteId'),
            options: optionsSchema,
            query: z.object({ remoteSongId: text.min(1), remoteSource: source }).strict(),
        })
        .strict(),
    z.object({ method: z.literal('searchRemoteLyrics'), params: searchSchema, sources }).strict(),
    z.object({ method: z.literal('clearLyricsCache') }).strict(),
    z.object({ method: z.literal('getLyricsBinding'), scope: lyricsScopeSchema }).strict(),
    z
        .object({
            binding: lyricsBindingSchema,
            method: z.literal('setLyricsBinding'),
            scope: lyricsScopeSchema,
        })
        .strict(),
    z.object({ method: z.literal('listLyricsBindings') }).strict(),
    conversion('convertFurigana'),
    conversion('convertFuriganaFragment'),
    conversion('convertRomaji'),
    conversion('convertRomajiTokens'),
    conversion('parseLyricsTextTokens'),
]);

export interface BilibiliLyricsResponse {
    alignment: unknown;
    autoOffsetMs: null | number;
    extracted: unknown;
    result: null | ProviderLyricsResult;
}

export interface LyricsBridge {
    cascadeWordLevelLyrics(
        fallbacks: InternetProviderLyricSearchResponse[],
        options: LyricsFetchOptions,
        scope: LyricsScope,
        song: LyricsSongMetadata,
    ): Promise<null | ProviderLyricsResult>;
    clearLyricsCache(): Promise<void>;
    convertFurigana(text: string): Promise<string>;
    convertFuriganaFragment(text: string): Promise<string>;
    convertRomaji(text: string): Promise<string>;
    convertRomajiTokens(text: string): Promise<RomajiToken[]>;
    getBilibili?(params: Record<string, unknown>): Promise<BilibiliLyricsResponse>;
    getLyricsBinding(scope: LyricsScope): Promise<LyricsBinding | null>;
    getRemoteLyricsByRemoteId(
        query: LyricGetQuery,
        options: LyricsFetchOptions,
    ): Promise<null | ProviderLyricsResult>;
    getRemoteLyricsBySong(
        song: LyricsSongMetadata,
        options: LyricsFetchOptions,
        scope: LyricsScope,
    ): Promise<RemoteLyricsAutoResult>;
    listLyricsBindings(): Promise<LyricsBindingRecord[]>;
    parseLyricsTextTokens(text: string): Promise<LyricTextToken[]>;
    searchRemoteLyrics(
        params: LyricSearchQuery,
        sources: LyricSource[],
    ): Promise<Record<LyricSource, InternetProviderLyricSearchResponse[]>>;
    setLyricsBinding(scope: LyricsScope, binding: LyricsBinding): Promise<void>;
}

export type LyricsCommand = z.infer<typeof lyricsCommandSchema>;

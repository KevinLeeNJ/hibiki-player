import { z } from 'zod';

import {
    AudioCommand,
    AudioSnapshot,
    audioSnapshotSchema,
    VisualizerSamples,
    visualizerSamplesSchema,
} from './audio';
import { BACKEND_PROTOCOL_VERSION } from './constants';
import { LyricsBridge } from './lyrics';
import { MediaSessionAction, mediaSessionActionSchema, MediaSessionState } from './media-session';
import { SERVICE_METHOD_NAMES, serviceEventSchemas, serviceResultSchemas } from './services';
import { storageResultSchemas } from './storage';
import { CoverCacheBridge, MetadataBridge, ServerCacheBridge, StreamingBridge } from './streaming';

export const backendMethodSchema = z.enum([
    'hello',
    'health',
    'listOutputDevices',
    'shutdown',
    'load',
    'configure',
    'seek',
    'setPaused',
    'stop',
    'snapshot',
    'prepareNext',
    'visualizerSamples',
    'syncMediaSession',
    'setSuspended',
    'japaneseLyrics',
    'storeOpen',
    'lyricsCacheGet',
    'lyricsCachePut',
    'lyricsCacheFail',
    'lyricsCacheClear',
    'lyricsBindingGet',
    'lyricsBindingPut',
    'lyricsBindingList',
    'waveformGet',
    'waveformPut',
    ...SERVICE_METHOD_NAMES,
]);
export type BackendMethod = z.infer<typeof backendMethodSchema>;

export const outputDeviceSchema = z
    .object({ id: z.string().min(1), isDefault: z.boolean(), name: z.string() })
    .strict();

export const backendResultSchema = z.discriminatedUnion('method', [
    z
        .object({
            capabilities: z.array(z.enum(['health', 'listOutputDevices', 'audio', 'storage'])),
            method: z.literal('hello'),
        })
        .strict(),
    z.object({ method: z.literal('health'), uptimeMs: z.number().int().nonnegative() }).strict(),
    z
        .object({ devices: z.array(outputDeviceSchema), method: z.literal('listOutputDevices') })
        .strict(),
    z.object({ method: z.literal('shutdown') }).strict(),
    z.object({ method: z.literal('setSuspended') }).strict(),
    z
        .object({
            method: z.literal('japaneseLyrics'),
            result: z.unknown(),
            supported: z.boolean(),
        })
        .strict(),
    z
        .object({
            actions: z.array(mediaSessionActionSchema).max(16),
            method: z.literal('syncMediaSession'),
        })
        .strict(),
    z.object({ method: z.literal('load') }).strict(),
    z.object({ method: z.literal('configure') }).strict(),
    z.object({ method: z.literal('seek') }).strict(),
    z.object({ method: z.literal('setPaused') }).strict(),
    z.object({ method: z.literal('stop') }).strict(),
    z.object({ method: z.literal('prepareNext') }).strict(),
    z.object({ method: z.literal('snapshot'), snapshot: audioSnapshotSchema }).strict(),
    z
        .object({
            method: z.literal('visualizerSamples'),
            samples: visualizerSamplesSchema.nullable(),
        })
        .strict(),
    ...storageResultSchemas,
    ...serviceResultSchemas,
]);

const envelope = {
    protocolVersion: z.literal(BACKEND_PROTOCOL_VERSION),
    requestId: z.string().min(1).max(128),
    sessionId: z.string().min(1).max(128),
};

export const backendResponseSchema = z.union([
    z.object({ ...envelope, result: backendResultSchema }).strict(),
    z
        .object({
            ...envelope,
            error: z.object({ code: z.string(), message: z.string() }).strict(),
        })
        .strict(),
]);

export const memoryPressureLevelSchema = z.enum(['warn', 'critical']);
export type MemoryPressureLevel = z.infer<typeof memoryPressureLevelSchema>;

export const backendEventSchema = z.discriminatedUnion('type', [
    z.object({ snapshot: audioSnapshotSchema, type: z.literal('audioStateChanged') }).strict(),
    z.object({ snapshot: audioSnapshotSchema, type: z.literal('positionHeartbeat') }).strict(),
    z.object({ action: mediaSessionActionSchema, type: z.literal('mediaRemoteAction') }).strict(),
    z.object({ level: memoryPressureLevelSchema, type: z.literal('memoryPressure') }).strict(),
    z
        .object({
            instanceId: z.string().min(1),
            partial: z.boolean().optional(),
            peaks: z.array(z.number().int().min(0).max(255)).length(256),
            type: z.literal('waveformReady'),
        })
        .strict(),
    ...serviceEventSchemas,
]);

export const backendEventFrameSchema = z
    .object({
        event: backendEventSchema,
        protocolVersion: z.literal(BACKEND_PROTOCOL_VERSION),
        sessionId: z.string().min(1).max(128),
    })
    .strict();

export type AudioBackendEvent = Extract<
    BackendEvent,
    { type: 'audioStateChanged' | 'positionHeartbeat' | 'waveformReady' }
>;
export type BackendEvent = z.infer<typeof backendEventSchema>;
export type BackendEventFrame = z.infer<typeof backendEventFrameSchema>;
export type BackendResult = z.infer<typeof backendResultSchema>;
// This contract contains no Electron or Node types. M3 can provide the same methods.
export interface HostBridge {
    audio: {
        command(command: AudioCommand): Promise<void>;
        onEvent(listener: (event: AudioBackendEvent) => void): () => void;
        openVisualizerStream?(sessionId: string): () => void;
        snapshot(): Promise<AudioSnapshot>;
        visualizerSamples(): Promise<null | VisualizerSamples>;
    };
    backend: {
        health(): Promise<Extract<BackendResult, { method: 'health' }>>;
        listOutputDevices(): Promise<Extract<BackendResult, { method: 'listOutputDevices' }>>;
        onMemoryPressure?(listener: (level: MemoryPressureLevel) => void): () => void;
    };
    coverCache?: CoverCacheBridge;
    localLibrary?: {
        delete(libraryId: string): Promise<unknown>;
        query<T = unknown>(
            libraryId: string,
            action: string,
            params?: Record<string, unknown>,
        ): Promise<T>;
        register(params: {
            folders: string[];
            libraryId: string;
            name: string;
        }): Promise<unknown>;
        scan(
            libraryId: string,
            full?: boolean,
        ): Promise<{ count: number; folderCount: number; scanning: boolean }>;
        scanStatus(
            libraryId: string,
        ): Promise<{ count: number; folderCount: number; scanning: boolean }>;
    };
    lyrics: LyricsBridge;
    mediaSession: {
        onAction(listener: (action: MediaSessionAction) => void): () => void;
        sync(state: MediaSessionState | null): Promise<MediaSessionAction[]>;
    };
    metadata?: MetadataBridge;
    serverCache?: ServerCacheBridge;
    streaming?: StreamingBridge;
    waveform: {
        clear?: () => Promise<void>;
        get(cacheKey: string): Promise<null | number[]>;
        put(cacheKey: string, peaks: number[]): Promise<void>;
    };
}

export type OutputDevice = z.infer<typeof outputDeviceSchema>;

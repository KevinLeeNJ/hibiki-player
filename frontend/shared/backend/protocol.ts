import { z } from 'zod';

import {
    AudioCommand,
    audioFeaturesSchema,
    AudioSnapshot,
    audioSnapshotSchema,
    VisualizerSamples,
} from './audio';
import { LyricsBridge } from './lyrics';
import { MediaSessionAction, mediaSessionActionSchema, MediaSessionState } from './media-session';
import { RecommendationBridge } from './recommendation';
import { CoverCacheBridge, MetadataBridge, ServerCacheBridge, StreamingBridge } from './streaming';

export const outputDeviceSchema = z
    .object({ id: z.string().min(1), isDefault: z.boolean(), name: z.string() })
    .strict();

export const memoryPressureLevelSchema = z.enum(['warn', 'critical']);
export type MemoryPressureLevel = z.infer<typeof memoryPressureLevelSchema>;

export const backendEventSchema = z.discriminatedUnion('type', [
    z.object({ snapshot: audioSnapshotSchema, type: z.literal('audioStateChanged') }).strict(),
    z.object({ snapshot: audioSnapshotSchema, type: z.literal('positionHeartbeat') }).strict(),
    z.object({ action: mediaSessionActionSchema, type: z.literal('mediaRemoteAction') }).strict(),
    z.object({ level: memoryPressureLevelSchema, type: z.literal('memoryPressure') }).strict(),
    z
        .object({
            features: audioFeaturesSchema.optional(),
            instanceId: z.string().min(1),
            partial: z.boolean().optional(),
            peaks: z.array(z.number().int().min(0).max(255)).length(256),
            type: z.literal('waveformReady'),
        })
        .strict(),
    z
        .object({
            content: z.string(),
            exists: z.boolean(),
            path: z.string(),
            type: z.literal('customCssUpdated'),
        })
        .strict(),
    z
        .object({
            themes: z.array(z.unknown()),
            type: z.literal('customThemesUpdated'),
        })
        .strict(),
    z
        .object({
            channel: z.string().min(1),
            payload: z.unknown().optional(),
            type: z.literal('dlnaHostEvent'),
        })
        .strict(),
    z
        .object({
            action: z.unknown(),
            type: z.literal('mprisAction'),
        })
        .strict(),
]);

export type AudioBackendEvent = Extract<
    BackendEvent,
    { type: 'audioStateChanged' | 'positionHeartbeat' | 'waveformReady' }
>;
export type BackendEvent = z.infer<typeof backendEventSchema>;
export interface HostBridge {
    audio: {
        command(command: AudioCommand): Promise<void>;
        onEvent(listener: (event: AudioBackendEvent) => void): () => void;
        openVisualizerStream?(sessionId: string): () => void;
        snapshot(): Promise<AudioSnapshot>;
        visualizerSamples(): Promise<null | VisualizerSamples>;
    };
    backend: {
        health(): Promise<{ method: 'health'; uptimeMs: number }>;
        listOutputDevices(): Promise<{ devices: OutputDevice[]; method: 'listOutputDevices' }>;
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
    recommendation?: RecommendationBridge;
    serverCache?: ServerCacheBridge;
    streaming?: StreamingBridge;
    waveform: {
        clear?: () => Promise<void>;
        get(cacheKey: string): Promise<null | number[]>;
        put(cacheKey: string, peaks: number[]): Promise<void>;
    };
}

export type OutputDevice = z.infer<typeof outputDeviceSchema>;

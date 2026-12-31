import { z } from 'zod';

export const audioTransitionSchema = z
    .object({
        crossfadeDuration: z.number().min(0).max(21),
        crossfadeStyle: z.enum(['equalPower', 'exponential', 'linear', 'sCurve']),
        mode: z.enum(['gapless', 'crossfade', 'none', 'smart']),
    })
    .strict();

export const replayGainModeSchema = z.enum(['no', 'auto', 'track', 'album']);

export const audioSettingsSchema = z
    .object({
        compressor: z
            .object({
                attack: z.number().min(0).max(1000),
                enabled: z.boolean(),
                knee: z.number().min(0).max(40),
                makeup: z.number().min(0).max(40),
                ratio: z.number().min(1).max(20),
                release: z.number().min(0).max(5000),
                threshold: z.number().min(-100).max(0),
            })
            .strict(),
        deviceId: z.string().max(2048).nullable(),
        equalizer: z
            .object({
                bands: z
                    .array(
                        z
                            .object({
                                freq: z.number().min(10).max(24000),
                                gain: z.number().min(-24).max(24),
                            })
                            .strict(),
                    )
                    .max(32),
                enabled: z.boolean(),
                preamp: z.number().min(-24).max(24),
            })
            .strict(),
        exclusive: z.boolean().optional(),
        fadeOnPause: z.boolean(),
        muted: z.boolean(),
        preservePitch: z.boolean(),
        replayGain: z
            .object({
                clip: z.boolean(),
                fallbackDb: z.number().finite().optional(),
                mode: replayGainModeSchema,
                preampDb: z.number().finite(),
            })
            .strict()
            .optional(),
        sampleRate: z.number().int().min(8000).max(384000).optional(),
        speed: z.number().min(0.5).max(2),
        transition: audioTransitionSchema.optional(),
        volume: z.number().min(0).max(100),
    })
    .strict();

const unit = z.number().finite().min(0).max(1);
export const transitionHintsSchema = z.object({
    bpm: z.number().finite().min(0).max(300),
    confidence: unit,
    introEnergy: unit,
    introMs: z.number().int().min(0).max(8000),
    outroEnergy: unit,
    outroMs: z.number().int().min(0).max(8000),
}).strict();

export const audioFeaturesSchema = transitionHintsSchema.extend({
    chroma: z.array(unit).length(12),
    dynamics: unit,
    energy: unit,
    onsets: z.array(z.number().int().min(0).max(255)).max(15000),
    rhythm: z.array(unit).length(8),
    stepMs: z.literal(40),
    timbre: z.array(unit).length(8),
}).strict();
export type AudioFeatures = z.infer<typeof audioFeaturesSchema>;

export const audioTrackSchema = z
    .object({
        analysis: z.enum(['live','preview','lyrics']).optional(),
        duration: z.number().finite().min(0),
        gainDb: z.number().min(-60).max(30),
        instanceId: z.string().min(1).max(128),
        loudnessKey: z.string().min(1).max(512).optional(),
        queueRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        replayGain: z
            .object({
                albumGain: z.number().finite().optional(),
                albumPeak: z.number().positive().finite().optional(),
                trackGain: z.number().finite().optional(),
                trackPeak: z.number().positive().finite().optional(),
            })
            .strict()
            .optional(),
        transitionHints: transitionHintsSchema.optional(),
        url: z
            .string()
            .url()
            .max(16384)
            .refine((value) => ['file:', 'http:', 'https:'].includes(new URL(value).protocol)),
        waveformPreview: z.boolean().optional(),
    })
    .strict();

export const audioCommandSchema = z.discriminatedUnion('method', [
    z
        .object({
            method: z.literal('load'),
            params: z
                .object({
                    paused: z.boolean(),
                    settings: audioSettingsSchema,
                    start: z.number().min(0),
                    track: audioTrackSchema,
                })
                .strict(),
        })
        .strict(),
    z.object({ method: z.literal('configure'), params: audioSettingsSchema }).strict(),
    z
        .object({
            method: z.literal('seek'),
            params: z.object({ position: z.number().min(0) }).strict(),
        })
        .strict(),
    z
        .object({
            method: z.literal('setPaused'),
            params: z.object({ paused: z.boolean() }).strict(),
        })
        .strict(),
    z.object({ method: z.literal('stop') }).strict(),
    z.object({ method: z.literal('snapshot') }).strict(),
    z.object({ method: z.literal('visualizerSamples') }).strict(),
    z
        .object({
            method: z.literal('prepareNext'),
            params: z.object({ track: audioTrackSchema.nullable() }).strict(),
        })
        .strict(),
]);

export const audioSnapshotSchema = z
    .object({
        buffering: z.boolean(),
        duration: z.number().nonnegative(),
        ended: z.boolean(),
        endpointBufferEmpty: z.number().int().nonnegative().optional(),
        error: z.string().nullable(),
        instanceId: z.string().nullable(),
        lowEndpointPadding: z.number().int().nonnegative().optional(),
        maxCallbackGapMs: z.number().nonnegative().optional(),
        output: z
            .object({
                backend: z.enum([
                    'wasapiShared',
                    'wasapiExclusive',
                    'cpalShared',
                    'coreAudioShared',
                    'coreAudioExclusive',
                ]),
                endpointBufferFrames: z.number().int().nonnegative(),
            })
            .strict()
            .optional(),
        outputLatencyMs: z.number().nonnegative(),
        paused: z.boolean(),
        position: z.number().nonnegative(),
        queueRevision: z.number().int().nonnegative(),
        recoveries: z.number().int().nonnegative().optional(),
        sampleRate: z.number().int().nonnegative(),
        sourceSampleRate: z.number().int().nonnegative().optional(),
        transitionRateMismatch: z.boolean().optional(),
        underruns: z.number().int().nonnegative(),
    })
    .strict();

export const visualizerSamplesSchema = z
    .object({
        generation: z.number().int().nonnegative(),
        pcm: z.string().min(8).max(204800),
        sampleRate: z.number().int().min(8000).max(384000),
    })
    .strict();

export type AudioCommand = z.infer<typeof audioCommandSchema>;
export type AudioSettings = z.infer<typeof audioSettingsSchema>;
export type AudioSnapshot = z.infer<typeof audioSnapshotSchema>;
export type AudioTrack = z.infer<typeof audioTrackSchema>;
export type AudioTransition = z.infer<typeof audioTransitionSchema>;
export type VisualizerSamples = z.infer<typeof visualizerSamplesSchema>;

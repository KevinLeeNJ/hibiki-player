import { afterEach, expect, it, vi } from 'vitest';

import { restoreAudioFeatures } from '/@/renderer/features/player/audio-player/audio-features';
import { prepareTrackAnalysis } from '/@/renderer/features/player/audio-player/track-analysis';
import { requestWaveformPreview } from '/@/renderer/features/player/audio-player/waveform-request';
import { audioTrackSchema } from '/@/shared/backend/audio';
import { backendEventSchema } from '/@/shared/backend/protocol';

vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    restoreAudioFeatures: vi.fn(),
}));
vi.mock('/@/renderer/features/player/audio-player/waveform-request', () => ({
    requestWaveformPreview: vi.fn(),
}));

const needs = {
    durationMs: 240000,
    lyrics: false,
    recommend: false,
    smart: false,
    waveform: false,
};
const hints = {
    bpm: 120,
    confidence: 0.8,
    introEnergy: 0.3,
    introMs: 40,
    outroEnergy: 0.1,
    outroMs: 500,
};
const features = {
    ...hints,
    chroma: Array(12).fill(0),
    dynamics: 0.4,
    energy: 0.3,
    onsets: [0, 255],
    rhythm: Array(8).fill(0),
    stepMs: 40 as const,
    timbre: Array(8).fill(0),
};
afterEach(() => {
    vi.resetAllMocks();
    vi.useRealTimers();
});

it('shares one eager scan and leaves ordinary listening on the live decoder', async () => {
    expect(await prepareTrackAnalysis('song', needs)).toEqual({ analysis: 'live' });
    for (const request of [{ recommend: true }, { smart: true }]) {
        expect(await prepareTrackAnalysis('song', { ...needs, ...request })).toEqual({
            analysis: 'preview',
            waveformPreview: true,
        });
    }
    vi.mocked(requestWaveformPreview).mockResolvedValue(true);
    expect(await prepareTrackAnalysis('song', { ...needs, waveform: true })).toEqual({
        analysis: 'preview',
        waveformPreview: true,
    });
    expect(
        await prepareTrackAnalysis('song', { ...needs, lyrics: true, smart: true, waveform: true }),
    ).toEqual({ analysis: 'lyrics', waveformPreview: true });
});

it('reuses an existing summary, sends only mix hints and requests missing peaks separately', async () => {
    vi.mocked(restoreAudioFeatures).mockResolvedValue(features);
    expect(await prepareTrackAnalysis('song', { ...needs, lyrics: true })).toEqual({});
    vi.mocked(requestWaveformPreview).mockResolvedValue(true);
    const request = await prepareTrackAnalysis('song', { ...needs, smart: true, waveform: true });
    expect(request).toEqual({ transitionHints: hints, waveformPreview: true });
    expect(
        audioTrackSchema.safeParse({
            ...request,
            duration: 240,
            gainDb: 0,
            instanceId: 'a',
            queueRevision: 1,
            url: 'file:///music.wav',
        }).success,
    ).toBe(true);
    vi.mocked(restoreAudioFeatures).mockResolvedValue({ ...features, onsets: [] });
    expect(await prepareTrackAnalysis('song', { ...needs, lyrics: true })).toEqual({
        analysis: 'lyrics',
        waveformPreview: true,
    });
});

it('caps cache latency and skips analysis outside the supported duration', async () => {
    vi.useFakeTimers();
    vi.mocked(restoreAudioFeatures).mockReturnValue(new Promise(() => {}));
    const pending = prepareTrackAnalysis('song', needs);
    await vi.advanceTimersByTimeAsync(12);
    expect(await pending).toEqual({ analysis: 'live' });
    vi.mocked(requestWaveformPreview).mockResolvedValue(true);
    for (const durationMs of [0, 1999, 600001]) {
        expect(
            await prepareTrackAnalysis('song', {
                ...needs,
                durationMs,
                lyrics: true,
                waveform: true,
            }),
        ).toEqual({ waveformPreview: true });
    }
    expect(restoreAudioFeatures).toHaveBeenCalledTimes(1);
});

it('checks native envelope length, resolution and byte ranges', () => {
    const event = {
        features,
        instanceId: 'a',
        partial: false,
        peaks: Array(256).fill(1),
        type: 'waveformReady',
    };
    expect(backendEventSchema.safeParse(event).success).toBe(true);
    for (const invalid of [
        { onsets: [256] },
        { onsets: Array(15001).fill(0) },
        { stepMs: 50 },
        { bpm: Infinity },
    ]) {
        expect(
            backendEventSchema.safeParse({ ...event, features: { ...features, ...invalid } })
                .success,
        ).toBe(false);
    }
});

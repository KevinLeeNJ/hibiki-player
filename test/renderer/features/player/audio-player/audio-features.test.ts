// @vitest-environment jsdom
import type { AudioFeatures } from '/@/shared/backend/audio';
import type { Song } from '/@/shared/types/domain-types';

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    readFeatures,
    writeFeatures,
} from '/@/renderer/features/player/audio-player/audio-feature-store';
import {
    clearAudioFeatures,
    publishAudioFeatures,
    readSongFeatures,
    restoreAudioFeatures,
    useSongFeatures,
    waitForSongFeatures,
} from '/@/renderer/features/player/audio-player/audio-features';

vi.mock('/@/renderer/features/player/audio-player/audio-feature-store', { spy: true });

const key = 'first:track:size:123';
const song = { _serverId: 'first', id: 'track', size: 123 } as Song;
const features: AudioFeatures = {
    bpm: 100,
    chroma: Array(12).fill(0.3),
    confidence: 1,
    dynamics: 0.2,
    energy: 0.4,
    introEnergy: 0.4,
    introMs: 0,
    onsets: [33, 255],
    outroEnergy: 0.3,
    outroMs: 250,
    rhythm: Array(8).fill(0.6),
    stepMs: 40,
    timbre: Array(8).fill(0.2),
};

afterEach(async () => {
    cleanup();
    vi.useRealTimers();
    await clearAudioFeatures();
    vi.clearAllMocks();
});

describe('shared audio features', () => {
    it('uses memory without IndexedDB, isolating server and media revisions', async () => {
        publishAudioFeatures(key, features);
        expect(writeFeatures).toHaveBeenCalledWith(key, features);
        expect(await readSongFeatures([song])).toEqual(
            new Map([['track', { ...features, onsets: [] }]]),
        );
        expect(
            await readSongFeatures([
                { ...song, size: 12 },
                { ...song, _serverId: 'second' },
            ]),
        ).toEqual(new Map());
        expect(await restoreAudioFeatures(key)).toBe(features);
        await clearAudioFeatures('second');
        expect(await restoreAudioFeatures(key)).toBe(features);
        await clearAudioFeatures('first');
        expect(await restoreAudioFeatures(key)).toBeUndefined();
    });

    it('resolves the DJ wait on publication and releases missing tracks on timeout', async () => {
        vi.useFakeTimers();
        const pending = waitForSongFeatures(song);
        publishAudioFeatures(key, features);
        expect(await pending).toBe(features);
        expect(await waitForSongFeatures(song)).toBe(features);
        const missing = waitForSongFeatures({ ...song, id: 'absent' });
        await vi.advanceTimersByTimeAsync(650);
        expect(await missing).toBeUndefined();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('deduplicates concurrent reads and rejects stale results after a write or purge', async () => {
        vi.mocked(readFeatures).mockResolvedValueOnce([features]).mockResolvedValueOnce([features]);
        const read = restoreAudioFeatures(key);
        expect(restoreAudioFeatures(key)).toBe(read);
        const newer = { ...features, bpm: 120 };
        publishAudioFeatures(key, newer);
        expect(await read).toBe(newer);
        await clearAudioFeatures();
        const second = restoreAudioFeatures(key);
        await clearAudioFeatures('first');
        expect(await second).toBeUndefined();
    });

    it('deduplicates and chunks summary reads without fetching onset envelopes', async () => {
        const songs = Array.from({ length: 300 }, (_, i) => ({ ...song, id: String(i) }));
        vi.mocked(readFeatures)
            .mockResolvedValueOnce([features])
            .mockRejectedValueOnce(new Error('quota'));
        const result = await readSongFeatures([...songs, ...songs]);
        expect(readFeatures).toHaveBeenCalledTimes(2);
        expect(
            vi.mocked(readFeatures).mock.calls.map(([keys, full]) => [keys.length, full]),
        ).toEqual([
            [256, false],
            [44, false],
        ]);
        expect(result.get('0')).toEqual({ ...features, onsets: [] });
        expect(result.size).toBe(1);
    });

    it('observes changes only for the selected, enabled track', async () => {
        const { rerender, result } = renderHook(
            ({ enabled, selected }) => useSongFeatures(selected, enabled),
            { initialProps: { enabled: false, selected: song } },
        );
        expect(readFeatures).not.toHaveBeenCalled();
        rerender({ enabled: true, selected: song });
        act(() => publishAudioFeatures(key, features));
        expect(result.current).toBe(features);
        rerender({ enabled: true, selected: { ...song, size: 222 } });
        expect(result.current).toBeUndefined();
        rerender({ enabled: true, selected: song });
        await act(() => clearAudioFeatures());
        expect(result.current).toBeUndefined();
    });
});

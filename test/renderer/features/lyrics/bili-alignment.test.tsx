// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { fitBiliLyricsOffset } from '/@/renderer/features/lyrics/api/bili-lyric-alignment';
import { fitBiliOnsets } from '/@/renderer/features/lyrics/api/bili-onset-alignment';
import { lyricsLookupMetadata } from '/@/renderer/features/lyrics/api/bili-song';
import { fetchRemoteLyricsAuto } from '/@/renderer/features/lyrics/api/remote-lyrics';
import { toAmllLyrics } from '/@/renderer/features/lyrics/api/to-amll-lyrics';
import { useBiliLyricAlignment } from '/@/renderer/features/lyrics/hooks/use-bili-lyric-alignment';
import {
    buildWaveformCacheKey,
    publishLiveWaveform,
    resetWaveformCacheForTests,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import { bilibiliPageToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getLyricsSongMetadata, getMediaVersion } from '/@/shared/lyrics/song-identity';
import { QueueSong } from '/@/shared/types/domain-types';

const mocks = vi.hoisted(() => ({ features: vi.fn(), get: vi.fn(), lookup: vi.fn() }));
vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    useSongFeatures: mocks.features,
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            lyrics: { getRemoteLyricsBySong: mocks.lookup },
            waveform: { get: mocks.get },
        },
    }),
}));
vi.mock('/@/renderer/store', () => ({
    getServerById: () => undefined,
    useSettingsStore: { getState: () => ({ lyrics: { fetch: true, sources: ['netease'] } }) },
}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { warn: vi.fn() } }));

const song: QueueSong = {
    ...bilibiliPageToSong(
        {
            album: null,
            albumId: null,
            artists: ['Uploader'],
            cleanTitle: 'Collection',
            coverUrl: null,
            durationMs: null,
            extra: {},
            id: 'BV1',
            pageCount: 3,
            platform: 'bili',
            qualities: [],
            title: 'Collection',
            trackNumber: null,
            webUrl: null,
            year: null,
        },
        { cid: 222, durationSecs: 128, page: 2, part: '【高音质】Singer - 《Song》 MV' },
    ),
    _uniqueId: 'q',
};
const key = buildWaveformCacheKey(song._serverId, song.id, getMediaVersion(song));
const starts = [
    10, 21, 26, 33, 48, 61, 70, 91, 102, 110, 144, 156, 163, 174, 187, 190, 196, 222, 234, 241,
];
const lines = starts.map((i) => ({ startMs: i * 500, text: 'vocal' }));
function waveform(lag: number) {
    const peaks = Array.from({ length: 256 }, (_, i) => 40 + ((i * 43) % 27));
    for (const i of starts) peaks[i + lag] += 155;
    return peaks;
}

afterEach(() => {
    cleanup();
    resetWaveformCacheForTests();
    vi.resetAllMocks();
});

it('looks up the actual Bili part with its original cache identity and leaves local metadata intact', async () => {
    mocks.lookup.mockResolvedValue({ fallbacks: [], result: null });
    await fetchRemoteLyricsAuto(song, song._serverId);
    expect(mocks.lookup).toHaveBeenCalledWith(
        expect.objectContaining({
            album: null,
            artistName: 'Singer',
            artists: [{ name: 'Singer' }],
            duration: 128000,
            name: 'Song',
        }),
        expect.objectContaining({ sources: ['netease'] }),
        expect.objectContaining({ serverId: 'online:bili', songId: 'bili:BV1:222' }),
    );
    const local = { ...song, _serverId: 'local' };
    expect(lyricsLookupMetadata(local)).toEqual(getLyricsSongMetadata(local));
});

it('keeps a song title from the parent video if the part label is generic', () => {
    const video = { ...song, name: '《Song》 - Artist - P1 正片' };
    expect(lyricsLookupMetadata(video)).toMatchObject({ artistName: 'Artist', name: 'Song' });
});

it.each([-5, 0, 7])('fits the sign of a %i bucket audio delay', (lag) => {
    expect(fitBiliLyricsOffset(lines, song.duration, waveform(lag))).toBe(lag ? -lag * 500 : 0);
});

it('rejects sparse lyrics, incomplete audio, constant volume and conflicting halves', () => {
    const fit = (peaks: number[]) => fitBiliLyricsOffset(lines, song.duration, peaks);
    expect(fitBiliLyricsOffset(lines.slice(0, 4), song.duration, waveform(5))).toBe(0);
    expect(fit(waveform(5).fill(0, 70))).toBe(0);
    expect(fit(waveform(5).fill(60))).toBe(0);
    expect(fit([...waveform(5).slice(0, 128), ...waveform(-3).slice(128)])).toBe(0);
});

it('reacts to live peaks and drops the correction on manual zero or a song change', () => {
    mocks.get.mockResolvedValue(null);
    const { rerender, result } = renderHook(
        ({ offset, track }: { offset: null | number; track: QueueSong }) =>
            useBiliLyricAlignment(track, lines, offset),
        { initialProps: { offset: null as null | number, track: song } },
    );
    expect(result.current).toBeNull();
    act(() => publishLiveWaveform(key, waveform(4), true));
    expect(result.current).toEqual({ delayMs: 2000, scale: 1 });
    rerender({ offset: 0, track: song });
    expect(result.current).toBeNull();
    rerender({ offset: null, track: { ...song, _serverId: 'local' } });
    expect(result.current).toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(1);
});

it('uses the cached waveform on repeat playback', async () => {
    mocks.get.mockResolvedValue(waveform(-4));
    const { result } = renderHook(() => useBiliLyricAlignment(song, lines, null));
    await waitFor(() => expect(result.current).toEqual({ delayMs: -2000, scale: 1 }));
    expect(mocks.get).toHaveBeenCalledWith(key);
});

function features(delay: number, drift = 0) {
    const onsets = Array.from({ length: 3200 }, (_, i) => 15 + ((i * 37) % 19));
    for (const { startMs } of lines) onsets[Math.round((startMs * (1 + drift) + delay) / 40)] = 220;
    return { onsets, stepMs: 40 as const };
}

it.each([-360, 680])(
    'fits a %i ms delay despite occasional missing vocals and louder percussion',
    (delay) => {
        const data = features(delay);
        for (let i = 0; i < data.onsets.length; i += 12) data.onsets[i] = 255;
        for (const i of [1, 7, 14]) data.onsets[Math.round((lines[i].startMs + delay) / 40)] = 0;
        expect(fitBiliOnsets(lines, data)).toEqual({ delayMs: delay, scale: 1 });
    },
);

it.each([-0.005, 0.004])(
    'corrects small tempo drift of %f without mutating the lyric source',
    (drift) => {
        const timing = fitBiliOnsets(lines, features(680, drift));
        expect(timing).not.toBeNull();
        const output = toAmllLyrics({ lyrics: lines, timing, translation: lines });
        for (const [index, line] of output.entries()) {
            const expected = starts[index] * 500 * (1 + drift) + 680;
            expect(Math.abs(line.startTime - expected)).toBeLessThanOrEqual(60);
            expect(line.words[0].startTime).toBe(line.startTime);
            expect(line.translatedLyric).toBe('vocal');
            expect(lines[index].startMs).toBe(starts[index] * 500);
        }
        expect(output.at(-1)?.endTime).toBe(999 * 60 * 1000);
    },
);

it('rejects two competing vocals, instrumental beats, inconsistent halves and sparse evidence', () => {
    const a = features(680);
    const b = features(-520);
    const fit = (onsets: number[]) => fitBiliOnsets(lines, { onsets, stepMs: 40 });
    expect(fit(a.onsets.map((v, i) => Math.max(v, b.onsets[i])))).toBeNull();
    expect(fit(a.onsets.map((_, i) => (i % 12 ? 0 : 255)))).toBeNull();
    expect(fit([...a.onsets.slice(0, 1600), ...b.onsets.slice(1600)])).toBeNull();
    expect(fit(a.onsets.slice(0, 1600))).toBeNull();
    expect(fit(a.onsets.fill(0))).toBeNull();
});

it('prefers fine analysis, respects manual zero and never overrides an ambiguous result with peaks', async () => {
    mocks.get.mockResolvedValue(null);
    mocks.features.mockReturnValue(features(680));
    const { rerender, result } = renderHook(
        (offset: null | number) => useBiliLyricAlignment(song, lines, offset),
        { initialProps: null as null | number },
    );
    await waitFor(() => expect(result.current).toEqual({ delayMs: 680, scale: 1 }));
    const timing = result.current;
    rerender(null);
    expect(result.current).toBe(timing);
    act(() => publishLiveWaveform(key, waveform(4), true));
    rerender(0);
    expect(result.current).toBeNull();
    expect(mocks.features).toHaveBeenLastCalledWith(song, false);
    mocks.features.mockReturnValue({ onsets: Array(3200).fill(0), stepMs: 40 });
    rerender(null);
    expect(result.current).toBeNull();
    mocks.features.mockReturnValue({ onsets: [], stepMs: 40 });
    rerender(null);
    expect(result.current).toEqual({ delayMs: 2000, scale: 1 });
});

it('shares one idle fit between views and immediately discards it when features change', async () => {
    const first = features(840);
    mocks.features.mockReturnValue(first);
    const { rerender, result } = renderHook(() => [
        useBiliLyricAlignment(song, lines),
        useBiliLyricAlignment(song, lines),
    ]);
    await waitFor(() => expect(result.current[1]).toEqual({ delayMs: 840, scale: 1 }));
    expect(result.current[0]).toBe(result.current[1]);
    mocks.features.mockReturnValue(features(-400));
    rerender();
    expect(result.current).toEqual([null, null]);
    await waitFor(() => expect(result.current[0]).toEqual({ delayMs: -400, scale: 1 }));
});

// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { fitBiliLyricsOffset } from '/@/renderer/features/lyrics/api/bili-lyric-alignment';
import { lyricsLookupMetadata } from '/@/renderer/features/lyrics/api/bili-song';
import { fetchRemoteLyricsAuto } from '/@/renderer/features/lyrics/api/remote-lyrics';
import { useBiliLyricAlignment } from '/@/renderer/features/lyrics/hooks/use-bili-lyric-alignment';
import {
    buildWaveformCacheKey,
    publishLiveWaveform,
    resetWaveformCacheForTests,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import { bilibiliPageToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getLyricsSongMetadata, getMediaVersion } from '/@/shared/lyrics/song-identity';
import { QueueSong } from '/@/shared/types/domain-types';

const mocks = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn() }));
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
    expect(result.current).toBe(0);
    act(() => publishLiveWaveform(key, waveform(4), true));
    expect(result.current).toBe(-2000);
    rerender({ offset: 0, track: song });
    expect(result.current).toBe(0);
    rerender({ offset: null, track: { ...song, _serverId: 'local' } });
    expect(result.current).toBe(0);
    expect(mocks.get).toHaveBeenCalledTimes(1);
});

it('uses the cached waveform on repeat playback', async () => {
    mocks.get.mockResolvedValue(waveform(-4));
    const { result } = renderHook(() => useBiliLyricAlignment(song, lines, null));
    await waitFor(() => expect(result.current).toBe(2000));
    expect(mocks.get).toHaveBeenCalledWith(key);
});

import type { AudioFeatures } from '/@/shared/backend/audio';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { fitBiliLyricsOffset } from '/@/renderer/features/lyrics/api/bili-lyric-alignment';
import {
    fitBiliOnsets,
    type LyricTiming,
} from '/@/renderer/features/lyrics/api/bili-onset-alignment';
import { isBiliMusic } from '/@/renderer/features/lyrics/api/bili-song';
import { useSongFeatures } from '/@/renderer/features/player/audio-player/audio-features';
import {
    buildWaveformCacheKey,
    getLiveWaveform,
    subscribeLiveWaveform,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import { restoreWaveform } from '/@/renderer/features/player/audio-player/waveform-request';
import { getMediaVersion } from '/@/shared/lyrics/song-identity';
import { Song, SynchronizedLyrics } from '/@/shared/types/domain-types';

export function useBiliLyricAlignment(
    song: null | Song | undefined,
    lines: null | SynchronizedLyrics,
    manualOffsetMs?: null | number,
) {
    const eligible = !!(song && isBiliMusic(song) && lines?.length && manualOffsetMs == null);
    const features = useSongFeatures(song, eligible && !!lines && lines.length >= 12);
    const analysis = eligible && features?.onsets.length ? features : undefined;
    const timing = useOnsetTiming(lines, analysis);
    const key =
        eligible && song && !analysis
            ? buildWaveformCacheKey(song._serverId, song.id, getMediaVersion(song))
            : null;
    const subscribe = useCallback(
        (notify: () => void) => (key ? subscribeLiveWaveform(key, notify) : () => {}),
        [key],
    );
    const peaks = useSyncExternalStore(subscribe, () => (key ? getLiveWaveform(key) : null));

    useEffect(() => {
        if (key) void restoreWaveform(key);
    }, [key]);

    const duration = song?.duration;
    return useMemo(() => {
        if (!lines) return null;
        // A negative result from the finer analysis vetoes the coarse fallback.
        if (analysis) return timing;
        const offset = duration && peaks ? fitBiliLyricsOffset(lines, duration, peaks) : 0;
        return offset ? { delayMs: -offset, scale: 1 } : null;
    }, [analysis, duration, lines, peaks, timing]);
}

// The fullscreen view and the panel can share the same immutable query data.
// Neither cache key should keep a track alive after its source has been evicted.
const fits = new WeakMap<AudioFeatures, WeakMap<SynchronizedLyrics, LyricTiming | null>>();

function useOnsetTiming(lines: null | SynchronizedLyrics, features?: AudioFeatures) {
    const [result, setResult] = useState<{
        features: AudioFeatures;
        lines: SynchronizedLyrics;
        timing: LyricTiming | null;
    }>();
    useEffect(() => {
        if (!features || !lines) return;
        const fit = () => {
            let cache = fits.get(features);
            if (!cache) {
                cache = new WeakMap();
                fits.set(features, cache);
            }
            let timing = cache.get(lines);
            if (timing === undefined) {
                timing = fitBiliOnsets(lines, features);
                cache.set(lines, timing);
            }
            setResult({ features, lines, timing });
        };
        if (typeof window.requestIdleCallback === 'function') {
            const id = window.requestIdleCallback(fit, { timeout: 300 });
            return () => window.cancelIdleCallback(id);
        }
        const timer = setTimeout(fit, 0);
        return () => clearTimeout(timer);
    }, [features, lines]);
    return result && result.features === features && result.lines === lines ? result.timing : null;
}

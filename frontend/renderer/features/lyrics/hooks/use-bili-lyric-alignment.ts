import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import { fitBiliLyricsOffset } from '/@/renderer/features/lyrics/api/bili-lyric-alignment';
import { isBiliMusic } from '/@/renderer/features/lyrics/api/bili-song';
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
    const key =
        song && isBiliMusic(song) && lines?.length && manualOffsetMs == null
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
    return useMemo(
        () => (lines && duration && peaks ? fitBiliLyricsOffset(lines, duration, peaks) : 0),
        [duration, lines, peaks],
    );
}

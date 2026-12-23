import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import { fitBiliLyricsOffset } from '/@/renderer/features/lyrics/api/bili-lyric-alignment';
import { isBiliMusic } from '/@/renderer/features/lyrics/api/bili-song';
import {
    buildWaveformCacheKey,
    getLiveWaveform,
    publishLiveWaveform,
    subscribeLiveWaveform,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { logger } from '/@/renderer/utils/logger';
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
        if (!key) return;
        let active = true;
        void getDesktopBridge()
            ?.hostBridge?.waveform?.get(key)
            .then((cached) => {
                if (active && cached?.length === 256) publishLiveWaveform(key, cached, true);
            })
            .catch((error) =>
                logger.warn('Cached waveform unavailable for lyric alignment', { error }),
            );
        return () => {
            active = false;
        };
    }, [key]);

    const duration = song?.duration;
    return useMemo(
        () => (lines && duration && peaks ? fitBiliLyricsOffset(lines, duration, peaks) : 0),
        [duration, lines, peaks],
    );
}

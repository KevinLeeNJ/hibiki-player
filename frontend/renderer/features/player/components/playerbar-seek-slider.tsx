import formatDuration from 'format-duration';
import { useCallback, useEffect, useRef, useState } from 'react';

import { CustomPlayerbarSlider } from './playerbar-slider';

import {
    nativePlaybackTimeMs,
    subscribeNativePlaybackResync,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { subscribePlayerSpeed, subscribePlayerStatus, usePlayerStoreBase } from '/@/renderer/store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { PlayerStatus } from '/@/shared/types/types';

interface PlayerbarSeekSliderProps {
    max: number;
    min: number;
}

const SEEK_RESOLVE_MS = 1000;
const MIN_TICK_MS = 100;
const MAX_TICK_MS = 300;

const clampRatio = (value: number, min: number, max: number): number => {
    const span = max - min;
    if (!Number.isFinite(span) || span <= 0) return 0;
    return Math.min(1, Math.max(0, (value - min) / span));
};

const getCurrentPlaybackSec = (): number => {
    const nativeMs = nativePlaybackTimeMs();
    return nativeMs !== undefined ? nativeMs / 1000 : useTimestampStoreBase.getState().timestamp;
};

export const PlayerbarSeekSlider = ({ max, min }: PlayerbarSeekSliderProps) => {
    const [isSeeking, setIsSeeking] = useState(false);
    const [seekValue, setSeekValue] = useState(0);
    const [releasedAt, setReleasedAt] = useState<null | number>(null);
    const currentSongUniqueId = usePlayerStoreBase((state) => state.getCurrentSong()?._uniqueId);
    const { mediaSeekToTimestamp } = usePlayer();
    const isDocumentVisible = useDocumentVisible();
    const pointerSeekingRef = useRef(false);
    const rootRef = useRef<HTMLDivElement | null>(null);

    const blurSliderIfFocused = useCallback(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && rootRef.current?.contains(active)) {
            active.blur();
        }
    }, []);

    const writeSeekRatio = useCallback((ratio: number) => {
        const rootEl = rootRef.current;
        const barEl = rootEl?.querySelector<HTMLElement>('.mantine-Slider-bar');
        if (barEl) {
            barEl.style.left = '0';
            barEl.style.right = 'auto';
            barEl.style.width = '100%';
            barEl.style.setProperty('--seek-ratio', String(ratio));
        }
        if (rootEl) {
            if (ratio <= 0) {
                rootEl.dataset.seekZero = 'true';
            } else {
                delete rootEl.dataset.seekZero;
            }
        }
    }, []);

    const syncProgress = useCallback(() => {
        if (isSeeking) {
            writeSeekRatio(clampRatio(seekValue, min, max));
            return;
        }
        writeSeekRatio(clampRatio(getCurrentPlaybackSec(), min, max));
    }, [isSeeking, max, min, seekValue, writeSeekRatio]);

    useEffect(() => {
        setIsSeeking(false);
        setReleasedAt(null);
    }, [currentSongUniqueId]);

    useEffect(() => {
        if (!isSeeking || releasedAt === null) {
            return;
        }

        const checkResolved = (timestampSec: number) => {
            const closeEnough = Math.abs(timestampSec - seekValue) < 0.5;
            const timedOut = Date.now() - releasedAt > SEEK_RESOLVE_MS;
            if (closeEnough || timedOut) {
                setIsSeeking(false);
                setReleasedAt(null);
            }
        };

        const unsub = subscribePlayerProgress(({ timestamp }) => checkResolved(timestamp));
        const timeoutId = setTimeout(() => {
            setIsSeeking(false);
            setReleasedAt(null);
        }, SEEK_RESOLVE_MS);

        return () => {
            unsub();
            clearTimeout(timeoutId);
        };
    }, [isSeeking, releasedAt, seekValue]);

    useEffect(() => {
        if (!isDocumentVisible) return;

        const bar = rootRef.current?.querySelector<HTMLElement>('.mantine-Slider-bar');
        let timerId: null | ReturnType<typeof setInterval> = null;

        const stopTicker = () => {
            if (timerId !== null) {
                clearInterval(timerId);
                timerId = null;
            }
        };

        const restartTicker = () => {
            stopTicker();
            syncProgress();

            const { speed, status } = usePlayerStoreBase.getState().player;
            const playing = status === PlayerStatus.PLAYING;
            // Keep the changing fill off the track's raster surface only while it moves.
            if (bar) {
                bar.style.willChange = max > min && (playing || isSeeking) ? 'transform' : '';
            }
            if (!playing || isSeeking || max <= min) {
                return;
            }

            const barWidth = rootRef.current?.clientWidth || 300;
            const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
            const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
            const msPerPixel = Math.floor(
                ((max - min) * 1000) / Math.max(1, barWidth * dpr * safeSpeed),
            );
            const intervalMs = Math.max(MIN_TICK_MS, Math.min(MAX_TICK_MS, msPerPixel));

            timerId = setInterval(syncProgress, intervalMs);
        };

        restartTicker();

        const unsubStatus = subscribePlayerStatus(restartTicker);
        const unsubSpeed = subscribePlayerSpeed(restartTicker);
        const unsubResync = subscribeNativePlaybackResync(restartTicker);
        const unsubProgress = subscribePlayerProgress(() => {
            if (nativePlaybackTimeMs() === undefined) {
                syncProgress();
            }
        });

        return () => {
            stopTicker();
            if (bar) bar.style.willChange = '';
            unsubStatus();
            unsubSpeed();
            unsubResync();
            unsubProgress();
        };
    }, [isDocumentVisible, isSeeking, max, min, syncProgress]);

    return (
        <CustomPlayerbarSlider
            data-composited-seek="true"
            label={(value) => formatDuration(value * 1000)}
            max={max}
            min={min}
            onChange={(e) => {
                setReleasedAt(null);
                setIsSeeking(true);
                setSeekValue(e);
            }}
            onChangeEnd={(e) => {
                setSeekValue(e);
                setIsSeeking(true);
                setReleasedAt(Date.now());
                mediaSeekToTimestamp(e);

                if (pointerSeekingRef.current) {
                    pointerSeekingRef.current = false;
                    blurSliderIfFocused();
                }
            }}
            onClick={(e) => {
                e?.stopPropagation();
                if (e && e.detail > 0) {
                    blurSliderIfFocused();
                }
            }}
            onPointerDown={() => {
                pointerSeekingRef.current = true;
            }}
            ref={rootRef}
            size={6}
            value={isSeeking ? seekValue : min}
            w="100%"
        />
    );
};

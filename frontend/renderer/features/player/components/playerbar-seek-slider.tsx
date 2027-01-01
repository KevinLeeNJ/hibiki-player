import formatDuration from 'format-duration';
import { useCallback, useEffect, useRef, useState } from 'react';

import { subscribePlayerbarProgress } from './playerbar-progress';
import { CustomPlayerbarSlider } from './playerbar-slider';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { usePlayerStoreBase } from '/@/renderer/store';
import { subscribePlayerProgress } from '/@/renderer/store/timestamp.store';

interface PlayerbarSeekSliderProps {
    max: number;
    min: number;
}

const SEEK_RESOLVE_MS = 1000;

const clampRatio = (value: number, min: number, max: number): number => {
    const span = max - min;
    if (!Number.isFinite(span) || span <= 0) return 0;
    return Math.min(1, Math.max(0, (value - min) / span));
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
        const setMoving = (moving: boolean) => {
            if (bar) bar.style.willChange = moving ? 'transform' : '';
        };
        const paint = (seconds: number) => writeSeekRatio(clampRatio(seconds, min, max));
        let unsubscribe: (() => void) | undefined;
        if (isSeeking) {
            paint(seekValue);
            setMoving(max > min);
        } else {
            unsubscribe = subscribePlayerbarProgress(
                max - min,
                () => rootRef.current?.clientWidth ?? 0,
                paint,
                setMoving,
            );
        }

        return () => {
            unsubscribe?.();
            setMoving(false);
        };
    }, [isDocumentVisible, isSeeking, max, min, seekValue, writeSeekRatio]);

    return (
        <CustomPlayerbarSlider
            data-composited-seek="true"
            disabled={max <= min}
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

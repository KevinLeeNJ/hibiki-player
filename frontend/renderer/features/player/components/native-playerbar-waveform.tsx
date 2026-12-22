import formatDuration from 'format-duration';
import { motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import styles from './playerbar-waveform.module.css';

import {
    nativePlaybackTimeMs,
    subscribeNativePlaybackResync,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import {
    buildWaveformCacheKey,
    getLiveWaveform,
    publishLiveWaveform,
    subscribeLiveWaveform,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    subscribePlayerSpeed,
    subscribePlayerStatus,
    usePlayerbarSlider,
    usePlayerSong,
    usePlayerStoreBase,
} from '/@/renderer/store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { useAppThemeColors } from '/@/renderer/themes/use-app-theme';
import { Text } from '/@/shared/components/text/text';
import { getMediaVersion } from '/@/shared/lyrics/song-identity';
import { PlayerStatus } from '/@/shared/types/types';

const CANVAS_HEIGHT = 18;
const MIN_TICK_MS = 100;
const MAX_TICK_MS = 300;
const EMPTY_PEAKS: number[] = Array.from({ length: 256 }, () => 0);

const computeBarY = (barHeight: number, barAlign: string | undefined): number => {
    if (barAlign === 'top') return 0;
    if (barAlign === 'bottom') return CANVAS_HEIGHT - barHeight;
    return (CANVAS_HEIGHT - barHeight) / 2;
};

const drawWaveformBars = (
    canvas: HTMLCanvasElement,
    peaks: number[],
    color: string,
    barWidth: number,
    barGap: number,
    barRadius: number,
    barAlign: string | undefined,
    normalize: boolean,
): void => {
    const rect = canvas.getBoundingClientRect();
    const cssWidth = Math.max(
        1,
        Math.round(rect.width || canvas.parentElement?.clientWidth || 300),
    );
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    const targetW = Math.round(cssWidth * dpr);
    const targetH = Math.round(CANVAS_HEIGHT * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, CANVAS_HEIGHT);
    ctx.fillStyle = color;

    const step = Math.max(2, barWidth + barGap);
    const barCount = Math.max(1, Math.floor(cssWidth / step));
    const maxVal = normalize ? Math.max(1, ...peaks) : 255;

    for (let i = 0; i < barCount; i++) {
        const peakIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
        const amplitude = (peaks[peakIdx] ?? 0) / maxVal;
        const barHeight = Math.max(2, Math.round(amplitude * (CANVAS_HEIGHT - 2)));
        const x = i * step;
        const y = computeBarY(barHeight, barAlign);

        if (barRadius > 0 && typeof ctx.roundRect === 'function') {
            ctx.beginPath();
            ctx.roundRect(x, y, barWidth, barHeight, barRadius);
            ctx.fill();
        } else {
            ctx.fillRect(x, y, barWidth, barHeight);
        }
    }
};

const getCurrentPlaybackSec = (): number => {
    const nativeMs = nativePlaybackTimeMs();
    return nativeMs !== undefined ? nativeMs / 1000 : useTimestampStoreBase.getState().timestamp;
};

export const NativePlayerbarWaveform = () => {
    const currentSong = usePlayerSong();
    const playerbarSlider = usePlayerbarSlider();
    const isDocumentVisible = useDocumentVisible();
    const { mediaSeekToTimestamp } = usePlayer();
    const { color } = useAppThemeColors();
    const primaryColor = (color['--theme-colors-primary'] as string) || 'rgb(53, 116, 252)';

    const songDuration = currentSong?.duration ? currentSong.duration / 1000 : 0;
    const cacheKey = currentSong
        ? buildWaveformCacheKey(currentSong._serverId, currentSong.id, getMediaVersion(currentSong))
        : null;

    const [peaks, setPeaks] = useState<number[]>(() =>
        cacheKey ? (getLiveWaveform(cacheKey) ?? EMPTY_PEAKS) : EMPTY_PEAKS,
    );
    const [isDragging, setIsDragging] = useState(false);
    const [dragRatio, setDragRatio] = useState(0);
    const [tooltipPosition, setTooltipPosition] = useState<null | { x: number; y: number }>(null);
    const [tooltipValue, setTooltipValue] = useState(0);

    const containerRef = useRef<HTMLDivElement>(null);
    const baseCanvasRef = useRef<HTMLCanvasElement>(null);
    const progressCanvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        if (!cacheKey) {
            setPeaks(EMPTY_PEAKS);
            return;
        }
        const live = getLiveWaveform(cacheKey);
        setPeaks(live ?? EMPTY_PEAKS);

        let cancelled = false;
        const waveformBridge = getDesktopBridge()?.hostBridge?.waveform;
        if (waveformBridge) {
            void waveformBridge
                .get(cacheKey)
                .then((cached) => {
                    if (!cancelled && cached && cached.length === 256) {
                        publishLiveWaveform(cacheKey, cached, true);
                        setPeaks(cached);
                    }
                })
                .catch(() => {});
        }

        const unsubscribe = subscribeLiveWaveform(cacheKey, (nextPeaks) => {
            if (!cancelled && nextPeaks.length === 256) {
                setPeaks(nextPeaks);
            }
        });

        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [cacheKey]);

    const renderCanvases = useCallback(() => {
        if (!baseCanvasRef.current || !progressCanvasRef.current) return;
        const barWidth = playerbarSlider?.barWidth ?? 2;
        const barGap = playerbarSlider?.barGap ?? 1;
        const barRadius = playerbarSlider?.barRadius ?? 1;
        const barAlign = playerbarSlider?.barAlign;
        const normalize = playerbarSlider?.stretched ?? false;

        drawWaveformBars(
            baseCanvasRef.current,
            peaks,
            'rgba(96, 96, 96, 1)',
            barWidth,
            barGap,
            barRadius,
            barAlign,
            normalize,
        );
        drawWaveformBars(
            progressCanvasRef.current,
            peaks,
            primaryColor,
            barWidth,
            barGap,
            barRadius,
            barAlign,
            normalize,
        );
    }, [
        peaks,
        playerbarSlider?.barAlign,
        playerbarSlider?.barGap,
        playerbarSlider?.barRadius,
        playerbarSlider?.barWidth,
        playerbarSlider?.stretched,
        primaryColor,
    ]);

    useEffect(() => {
        renderCanvases();
        const container = containerRef.current;
        if (!container || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => renderCanvases());
        observer.observe(container);
        return () => observer.disconnect();
    }, [renderCanvases]);

    useEffect(() => {
        const progressCanvas = progressCanvasRef.current;
        if (!progressCanvas) return;

        const applyRatio = (ratio: number) => {
            const pct = Math.min(100, Math.max(0, ratio * 100));
            progressCanvas.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
        };

        if (isDragging) {
            applyRatio(dragRatio);
            return;
        }

        const syncProgress = () => {
            if (songDuration <= 0) {
                applyRatio(0);
                return;
            }
            applyRatio(getCurrentPlaybackSec() / songDuration);
        };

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
            if (status !== PlayerStatus.PLAYING || !isDocumentVisible || songDuration <= 0) {
                return;
            }
            const barWidth = containerRef.current?.clientWidth || 300;
            const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
            const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
            const msPerPixel = Math.floor(
                (songDuration * 1000) / Math.max(1, barWidth * dpr * safeSpeed),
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
            unsubStatus();
            unsubSpeed();
            unsubResync();
            unsubProgress();
        };
    }, [dragRatio, isDocumentVisible, isDragging, songDuration]);

    const computeRatioFromClientX = (clientX: number): number => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return 0;
        return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    };

    const finishDrag = (commit: boolean, clientX: number) => {
        if (!isDragging) return;
        const ratio = computeRatioFromClientX(clientX);
        setIsDragging(false);
        setTooltipPosition(null);
        if (commit && songDuration > 0) {
            mediaSeekToTimestamp(ratio * songDuration);
        }
    };

    return (
        <div
            className={styles.wavesurferContainer}
            data-testid="native-playerbar-waveform"
            onClick={(e) => e?.stopPropagation()}
            onPointerCancel={(e) => finishDrag(false, e.clientX)}
            onPointerDown={(e) => {
                if (songDuration <= 0) return;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                const ratio = computeRatioFromClientX(e.clientX);
                const rect = e.currentTarget.getBoundingClientRect();
                setIsDragging(true);
                setDragRatio(ratio);
                setTooltipPosition({ x: e.clientX, y: rect.top });
                setTooltipValue(ratio * songDuration);
            }}
            onPointerMove={(e) => {
                if (!isDragging || songDuration <= 0) return;
                const ratio = computeRatioFromClientX(e.clientX);
                const rect = e.currentTarget.getBoundingClientRect();
                setDragRatio(ratio);
                setTooltipPosition({ x: e.clientX, y: rect.top });
                setTooltipValue(ratio * songDuration);
            }}
            onPointerUp={(e) => finishDrag(true, e.clientX)}
            ref={containerRef}
            style={{
                cursor: 'pointer',
                height: CANVAS_HEIGHT,
                position: 'relative',
                width: '100%',
            }}
        >
            <canvas
                ref={baseCanvasRef}
                style={{ display: 'block', height: CANVAS_HEIGHT, width: '100%' }}
            />
            <canvas
                ref={progressCanvasRef}
                style={{
                    display: 'block',
                    height: CANVAS_HEIGHT,
                    inset: 0,
                    pointerEvents: 'none',
                    position: 'absolute',
                    width: '100%',
                }}
            />
            {tooltipPosition && isDragging && (
                <motion.div
                    animate={{ opacity: 1, scale: 1, x: '-50%' }}
                    className={styles.tooltip}
                    initial={{ opacity: 0, scale: 0.8, x: '-50%' }}
                    style={{
                        left: `${tooltipPosition.x}px`,
                        position: 'fixed',
                        top: `${tooltipPosition.y - 40}px`,
                        zIndex: 1000,
                    }}
                    transition={{ duration: 0.15 }}
                >
                    <Text isNoSelect size="md">
                        {formatDuration(tooltipValue * 1000)}
                    </Text>
                </motion.div>
            )}
        </div>
    );
};

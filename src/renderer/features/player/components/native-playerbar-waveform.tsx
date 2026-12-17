import formatDuration from 'format-duration';
import { motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import styles from './playerbar-waveform.module.css';

import { nativePlaybackTimeMs } from '/@/renderer/features/player/audio-player/native-playback-clock';
import { PlayerbarSeekSlider } from '/@/renderer/features/player/components/playerbar-seek-slider';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    usePlayerbarSlider,
    usePlayerSong,
    usePlayerStatus,
    usePlayerTimestamp,
} from '/@/renderer/store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { useAppThemeColors } from '/@/renderer/themes/use-app-theme';
import { Text } from '/@/shared/components/text/text';
import { PlayerStatus } from '/@/shared/types/types';

const CANVAS_HEIGHT = 18;

const drawWaveformBars = (
    canvas: HTMLCanvasElement,
    peaks: number[],
    color: string,
    barWidth: number,
    barGap: number,
    barRadius: number,
    normalize: boolean,
): void => {
    const rect = canvas.getBoundingClientRect();
    const cssWidth = Math.max(
        1,
        Math.round(rect.width || canvas.parentElement?.clientWidth || 300),
    );
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(CANVAS_HEIGHT * dpr);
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
        const y = (CANVAS_HEIGHT - barHeight) / 2;

        if (barRadius > 0 && typeof ctx.roundRect === 'function') {
            ctx.beginPath();
            ctx.roundRect(x, y, barWidth, barHeight, barRadius);
            ctx.fill();
        } else {
            ctx.fillRect(x, y, barWidth, barHeight);
        }
    }
};

export const NativePlayerbarWaveform = () => {
    const currentSong = usePlayerSong();
    const playerbarSlider = usePlayerbarSlider();
    const currentTime = usePlayerTimestamp();
    const status = usePlayerStatus();
    const isDocumentVisible = useDocumentVisible();
    const { mediaSeekToTimestamp } = usePlayer();
    const { color } = useAppThemeColors();
    const primaryColor = (color['--theme-colors-primary'] as string) || 'rgb(53, 116, 252)';

    const songDuration = currentSong?.duration ? currentSong.duration / 1000 : 0;
    const cacheKey = currentSong ? `${currentSong._serverId || 'local'}:${currentSong.id}` : null;

    const [peaks, setPeaks] = useState<null | number[]>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [dragRatio, setDragRatio] = useState(0);
    const [tooltipPosition, setTooltipPosition] = useState<null | { x: number; y: number }>(null);
    const [tooltipValue, setTooltipValue] = useState(0);

    const containerRef = useRef<HTMLDivElement>(null);
    const baseCanvasRef = useRef<HTMLCanvasElement>(null);
    const progressCanvasRef = useRef<HTMLCanvasElement>(null);
    const songIdRef = useRef(currentSong?.id);
    songIdRef.current = currentSong?.id;

    useEffect(() => {
        setPeaks(null);
        if (!cacheKey || !getDesktopBridge()?.hostBridge?.waveform) {
            return;
        }
        let cancelled = false;
        void getDesktopBridge()!
            .hostBridge.waveform.get(cacheKey)
            .then((cached) => {
                if (!cancelled && cached && cached.length === 256) {
                    setPeaks(cached);
                }
            })
            .catch(() => {});

        const unsubscribe = getDesktopBridge()!.hostBridge.audio.onEvent((event) => {
            if (cancelled || event.type !== 'waveformReady') return;
            if (!songIdRef.current || !event.instanceId.includes(songIdRef.current)) {
                return;
            }
            setPeaks(event.peaks);
            void getDesktopBridge()!
                .hostBridge.waveform.put(cacheKey, event.peaks)
                .catch(() => {});
        });

        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [cacheKey]);

    const renderCanvases = useCallback(() => {
        if (!peaks || !baseCanvasRef.current || !progressCanvasRef.current) return;
        const barWidth = playerbarSlider?.barWidth ?? 2;
        const barGap = playerbarSlider?.barGap ?? 1;
        const barRadius = playerbarSlider?.barRadius ?? 1;
        const normalize = playerbarSlider?.stretched ?? false;

        drawWaveformBars(
            baseCanvasRef.current,
            peaks,
            'rgba(96, 96, 96, 1)',
            barWidth,
            barGap,
            barRadius,
            normalize,
        );
        drawWaveformBars(
            progressCanvasRef.current,
            peaks,
            primaryColor,
            barWidth,
            barGap,
            barRadius,
            normalize,
        );
    }, [
        peaks,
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
        if (!progressCanvas || !peaks) return;

        const applyRatio = (ratio: number) => {
            const pct = Math.min(100, Math.max(0, ratio * 100));
            progressCanvas.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
        };

        if (isDragging) {
            applyRatio(dragRatio);
            return;
        }

        const updateFromClock = () => {
            if (songDuration <= 0) {
                applyRatio(0);
                return;
            }
            const nativeMs = nativePlaybackTimeMs();
            const sec =
                nativeMs !== undefined
                    ? nativeMs / 1000
                    : useTimestampStoreBase.getState().timestamp;
            applyRatio(sec / songDuration);
        };

        updateFromClock();
        if (status !== PlayerStatus.PLAYING || !isDocumentVisible || songDuration <= 0) {
            return;
        }

        let rafId = 0;
        const tick = () => {
            updateFromClock();
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [currentTime, dragRatio, isDocumentVisible, isDragging, peaks, songDuration, status]);

    if (!peaks) {
        return <PlayerbarSeekSlider max={songDuration} min={0} />;
    }

    const computeRatioFromClientX = (clientX: number): number => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return 0;
        return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    };

    return (
        <div
            className={styles.wavesurferContainer}
            onClick={(e) => e?.stopPropagation()}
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
            onPointerUp={(e) => {
                if (!isDragging) return;
                const ratio = computeRatioFromClientX(e.clientX);
                setIsDragging(false);
                setTooltipPosition(null);
                if (songDuration > 0) {
                    mediaSeekToTimestamp(ratio * songDuration);
                }
            }}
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

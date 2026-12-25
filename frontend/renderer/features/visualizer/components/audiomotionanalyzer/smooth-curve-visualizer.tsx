import { useEffect, useRef } from 'react';

import { CoverGradientConfig } from './cover-gradient';
import {
    BezierSegment,
    CurvePoint,
    samplePerceptualBands,
    tameCurveSpikes,
} from './smooth-curve-math';

import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { getVisualizerAudioNodes } from '/@/renderer/features/player/utils/get-visualizer-audio-nodes';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { useAudioMotionSettings, usePlaybackType } from '/@/renderer/store';
import { usePlayerStatus } from '/@/renderer/store/player.store';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const BAND_COUNT = 140;
const FFT_SIZE = 4096;

const BUILT_IN_HORIZONTAL_GRADIENTS: Record<string, string[]> = {
    classic: ['#22c55e', '#84cc16', '#eab308', '#f97316', '#ef4444'],
    orangered: ['#fde047', '#fb923c', '#f97316', '#dc2626'],
    prism: ['#a855f7', '#ec4899', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6'],
    rainbow: ['#ec4899', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#6366f1'],
    steelblue: ['#bae6fd', '#60a5fa', '#3b82f6', '#1d4ed8'],
};

interface SmoothCurveVisualizerProps {
    className?: string;
    coverGradient: CoverGradientConfig;
}

export const SmoothCurveVisualizer = ({ className, coverGradient }: SmoothCurveVisualizerProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const { webAudio } = useWebAudio();
    const playbackType = usePlaybackType();
    const settings = useAudioMotionSettings();
    const isDocumentVisible = useDocumentVisible();
    const isPlaying = usePlayerStatus() === PlayerStatus.PLAYING;

    const smoothedLRef = useRef<number[]>(new Array<number>(BAND_COUNT).fill(0));
    const smoothedRRef = useRef<number[]>(new Array<number>(BAND_COUNT).fill(0));
    const coverGradientRef = useRef(coverGradient);
    coverGradientRef.current = coverGradient;
    const settingsRef = useRef(settings);
    settingsRef.current = settings;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = webAudio?.context;
        const nodes = getVisualizerAudioNodes(webAudio, playbackType);
        if (!context || nodes.length === 0) return;

        const isDual = settings.channelLayout === 'dual-combined';
        const splitter = isDual ? context.createChannelSplitter(2) : null;
        const analyserL = context.createAnalyser();
        const analyserR = isDual ? context.createAnalyser() : null;

        for (const analyser of [analyserL, analyserR]) {
            if (!analyser) continue;
            analyser.fftSize = FFT_SIZE;
            analyser.smoothingTimeConstant = 0.58;
            analyser.minDecibels = -80;
            analyser.maxDecibels = -22;
        }

        for (const node of nodes) {
            if (splitter && analyserR) {
                node.connect(splitter);
                splitter.connect(analyserL, 0);
                splitter.connect(analyserR, 1);
            } else {
                node.connect(analyserL);
            }
        }

        const disconnectNodes = () => {
            for (const node of nodes) {
                try {
                    if (splitter) node.disconnect(splitter);
                    else node.disconnect(analyserL);
                } catch {
                    // Ignore disconnect race during teardown.
                }
            }
            splitter?.disconnect();
            analyserL.disconnect();
            analyserR?.disconnect();
        };

        const dataL = new Uint8Array(analyserL.frequencyBinCount);
        const dataR = analyserR ? new Uint8Array(analyserR.frequencyBinCount) : null;
        const pointsScratch: CurvePoint[] = Array.from({ length: BAND_COUNT }, () => ({
            x: 0,
            y: 0,
        }));
        const segmentsScratch: BezierSegment[] = Array.from({ length: BAND_COUNT - 1 }, () => ({
            cp1x: 0,
            cp1y: 0,
            cp2x: 0,
            cp2y: 0,
            x: 0,
            y: 0,
        }));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            disconnectNodes();
            return;
        }

        const resize = () => {
            const rect = canvas.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const width = Math.max(1, Math.round(rect.width * dpr));
            const height = Math.max(1, Math.round(rect.height * dpr));
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
        };
        resize();

        const observer = new ResizeObserver(resize);
        observer.observe(canvas);

        let rafId: number | undefined;
        const draw = () => {
            const width = canvas.width;
            const height = canvas.height;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const activeSettings = settingsRef.current;
            const active = isDocumentVisible && (isPlaying || playbackType === PlayerType.WEB);

            ctx.clearRect(0, 0, width, height);

            if (active) {
                analyserL.getByteFrequencyData(dataL);
                if (analyserR && dataR) analyserR.getByteFrequencyData(dataR);
            } else {
                dataL.fill(0);
                dataR?.fill(0);
            }

            const attack = 0.42;
            const release = Math.max(0.08, 0.24 * (1 - activeSettings.smoothing * 0.48));
            const maxEnergyL = updateChannel(
                smoothedLRef.current,
                dataL,
                context.sampleRate,
                activeSettings.minFreq,
                activeSettings.maxFreq,
                attack,
                release,
            );
            const maxEnergyR =
                dataR !== null
                    ? updateChannel(
                          smoothedRRef.current,
                          dataR,
                          context.sampleRate,
                          activeSettings.minFreq,
                          activeSettings.maxFreq,
                          attack,
                          release,
                      )
                    : 0;

            const reflexRatio = Math.min(0.5, Math.max(0, activeSettings.reflexRatio));
            const baselineY = height * (1 - reflexRatio * 0.72 - 0.04);
            const usableHeight = Math.max(16, baselineY - height * 0.08);
            const reflectionHeight = Math.max(0, height - baselineY - height * 0.02);

            const lineGradL = createChannelGradient(
                ctx,
                width,
                activeSettings.colorMode,
                activeSettings.gradient,
                coverGradientRef.current,
                false,
            );
            const lineGradR = createChannelGradient(
                ctx,
                width,
                activeSettings.colorMode,
                'rainbow',
                coverGradientRef.current,
                true,
            );

            const channels =
                dataR !== null
                    ? [
                          {
                              fillAlpha: activeSettings.fillAlpha,
                              grad: lineGradR,
                              lineWidth: activeSettings.lineWidth * dpr,
                              values: smoothedRRef.current,
                          },
                          {
                              fillAlpha: activeSettings.fillAlpha,
                              grad: lineGradL,
                              lineWidth: activeSettings.lineWidth * dpr,
                              values: smoothedLRef.current,
                          },
                      ]
                    : [
                          {
                              fillAlpha: activeSettings.fillAlpha,
                              grad: lineGradL,
                              lineWidth: activeSettings.lineWidth * dpr,
                              values: smoothedLRef.current,
                          },
                      ];

            // Draw primary curves above baseline.
            for (const ch of channels) {
                fillCurvePoints(pointsScratch, ch.values, width, baselineY, usableHeight, 1);
                fillSmoothBeziers(segmentsScratch, pointsScratch, 0.48, baselineY, 0);
                renderCurveLayer(
                    ctx,
                    pointsScratch,
                    segmentsScratch,
                    baselineY,
                    width,
                    ch.grad,
                    Math.max(1.2 * dpr, ch.lineWidth),
                    ch.fillAlpha,
                    1,
                );
            }

            // Draw soft symmetric mirror reflection below baseline.
            if (reflexRatio > 0 && activeSettings.reflexAlpha > 0 && reflectionHeight > 2) {
                const reflexScale = reflectionHeight / usableHeight;
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, baselineY, width, reflectionHeight);
                ctx.clip();

                for (const ch of channels) {
                    fillCurvePoints(
                        pointsScratch,
                        ch.values,
                        width,
                        baselineY,
                        usableHeight * Math.min(1, reflexScale * 1.15),
                        -1,
                    );
                    fillSmoothBeziers(segmentsScratch, pointsScratch, 0.48, height, baselineY);
                    renderCurveLayer(
                        ctx,
                        pointsScratch,
                        segmentsScratch,
                        baselineY,
                        width,
                        ch.grad,
                        Math.max(1 * dpr, ch.lineWidth * 0.85),
                        ch.fillAlpha * 0.7,
                        activeSettings.reflexAlpha,
                    );
                }

                // Fade reflection smoothly toward the bottom edge.
                ctx.globalCompositeOperation = 'destination-out';
                const fadeMask = ctx.createLinearGradient(
                    0,
                    baselineY,
                    0,
                    baselineY + reflectionHeight,
                );
                fadeMask.addColorStop(0, 'rgba(0, 0, 0, 0.15)');
                fadeMask.addColorStop(0.65, 'rgba(0, 0, 0, 0.65)');
                fadeMask.addColorStop(1, 'rgba(0, 0, 0, 1)');
                ctx.fillStyle = fadeMask;
                ctx.fillRect(0, baselineY, width, reflectionHeight);
                ctx.restore();
            }

            if (active || Math.max(maxEnergyL, maxEnergyR) > 0.004) {
                rafId = requestAnimationFrame(draw);
            }
        };

        rafId = requestAnimationFrame(draw);

        return () => {
            if (rafId !== undefined) cancelAnimationFrame(rafId);
            observer.disconnect();
            disconnectNodes();
        };
    }, [isDocumentVisible, isPlaying, playbackType, settings.channelLayout, webAudio]);

    return <canvas className={className} ref={canvasRef} style={{ opacity: settings.opacity }} />;
};

function createChannelGradient(
    ctx: CanvasRenderingContext2D,
    width: number,
    colorMode: 'cover' | 'gradient',
    gradientName: string,
    coverGradient: CoverGradientConfig,
    isSecondary: boolean,
): CanvasGradient {
    const grad = ctx.createLinearGradient(0, 0, width, 0);
    const stops =
        colorMode === 'cover'
            ? coverGradient.colorStops.map((s) => s.color)
            : (BUILT_IN_HORIZONTAL_GRADIENTS[gradientName] ?? BUILT_IN_HORIZONTAL_GRADIENTS.prism);
    const ordered = isSecondary ? [...stops].reverse() : stops;
    ordered.forEach((color, idx) => {
        grad.addColorStop(ordered.length === 1 ? 0 : idx / (ordered.length - 1), color);
    });
    return grad;
}

function fillCurvePoints(
    out: CurvePoint[],
    values: number[],
    width: number,
    baselineY: number,
    amplitude: number,
    direction: -1 | 1,
): void {
    const count = values.length;
    const denom = Math.max(1, count - 1);
    for (let i = 0; i < count; i += 1) {
        out[i].x = (i / denom) * width;
        out[i].y = baselineY - direction * values[i] * amplitude;
    }
}

function fillSmoothBeziers(
    out: BezierSegment[],
    points: CurvePoint[],
    tension: number,
    maxY: number,
    minY: number,
): void {
    const scale = tension / 3;
    const lastIdx = points.length - 1;
    for (let i = 0; i < lastIdx; i += 1) {
        const p0 = points[i > 0 ? i - 1 : 0];
        const p1 = points[i];
        const p2 = points[i + 1];
        const p3 = points[i + 2 <= lastIdx ? i + 2 : lastIdx];
        const seg = out[i];
        seg.cp1x = p1.x + (p2.x - p0.x) * scale;
        seg.cp1y = Math.min(maxY, Math.max(minY, p1.y + (p2.y - p0.y) * scale));
        seg.cp2x = p2.x - (p3.x - p1.x) * scale;
        seg.cp2y = Math.min(maxY, Math.max(minY, p2.y - (p3.y - p1.y) * scale));
        seg.x = p2.x;
        seg.y = p2.y;
    }
}

function renderCurveLayer(
    ctx: CanvasRenderingContext2D,
    points: CurvePoint[],
    segments: BezierSegment[],
    baselineY: number,
    width: number,
    strokeStyle: CanvasGradient,
    lineWidth: number,
    fillAlpha: number,
    layerAlpha: number,
): void {
    if (segments.length === 0) return;

    ctx.save();
    if (fillAlpha > 0) {
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (const seg of segments) {
            ctx.bezierCurveTo(seg.cp1x, seg.cp1y, seg.cp2x, seg.cp2y, seg.x, seg.y);
        }
        ctx.lineTo(width, baselineY);
        ctx.lineTo(0, baselineY);
        ctx.closePath();
        ctx.globalAlpha = layerAlpha * fillAlpha;
        ctx.fillStyle = strokeStyle;
        ctx.fill();
    }

    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const seg of segments) {
        ctx.bezierCurveTo(seg.cp1x, seg.cp1y, seg.cp2x, seg.cp2y, seg.x, seg.y);
    }
    ctx.globalAlpha = layerAlpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = strokeStyle;
    ctx.stroke();
    ctx.restore();
}

function updateChannel(
    prev: number[],
    fftData: Uint8Array,
    sampleRate: number,
    minFreq: number,
    maxFreq: number,
    attack: number,
    release: number,
): number {
    const sampled = samplePerceptualBands(fftData, sampleRate, BAND_COUNT, minFreq, maxFreq);
    const tamed = tameCurveSpikes(sampled);
    let maxEnergy = 0;
    for (let i = 0; i < BAND_COUNT; i += 1) {
        const target = tamed[i] ?? 0;
        const rate = target > prev[i] ? attack : release;
        prev[i] = prev[i] + (target - prev[i]) * rate;
        if (prev[i] > maxEnergy) maxEnergy = prev[i];
    }
    return maxEnergy;
}

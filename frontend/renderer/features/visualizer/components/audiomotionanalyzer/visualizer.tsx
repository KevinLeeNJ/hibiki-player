import type AudioMotionAnalyzer from 'audiomotion-analyzer';

import { useEffect, useMemo, useRef, useState } from 'react';

import { SmoothCurveVisualizer } from './smooth-curve-visualizer';
import { COVER_GRADIENT_NAME, useVisualizerCoverGradient } from './use-visualizer-cover-gradient';
import styles from './visualizer.module.css';

import { useVisualizerExclusiveMode } from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { getVisualizerAudioNodes } from '/@/renderer/features/player/utils/get-visualizer-audio-nodes';
import { openVisualizerSettingsModal } from '/@/renderer/features/player/utils/open-visualizer-settings-modal';
import { ComponentErrorBoundary } from '/@/renderer/features/shared/components/component-error-boundary';
import { isInvalidAccessError } from '/@/renderer/features/visualizer/native-visualizer-input';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { useAudioMotionSettings, usePlaybackType } from '/@/renderer/store';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
} from '/@/renderer/store/full-screen-player.store';
import { usePlayerStatus } from '/@/renderer/store/player.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Group } from '/@/shared/components/group/group';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

export const Visualizer = () => (
    <ComponentErrorBoundary>
        <div className={styles.container}>
            <VisualizerActionToolbar />
            <VisualizerInner />
        </div>
    </ComponentErrorBoundary>
);

const VisualizerActionToolbar = () => {
    const { setStore } = useFullScreenPlayerStoreActions();
    const expanded = useFullScreenPlayerStore((state) => state.expanded);
    const visualizerExpanded = useFullScreenPlayerStore((state) => state.visualizerExpanded);

    return (
        <Group
            className={styles.iconGroup}
            gap="xs"
            pos="absolute"
            right="var(--theme-spacing-sm)"
            top="var(--theme-spacing-sm)"
        >
            <ActionIcon
                aria-label="Visualizer settings"
                icon="settings"
                iconProps={{ size: 'sm' }}
                onClick={openVisualizerSettingsModal}
                size="xs"
                variant="subtle"
            />
            {visualizerExpanded ? (
                <ActionIcon
                    aria-label="Exit fullscreen visualizer"
                    icon="arrowDownS"
                    iconProps={{ size: 'sm' }}
                    onClick={() =>
                        setStore({
                            expanded: useFullScreenPlayerStore.getState().visualizerReturnToPlayer,
                            visualizerExpanded: false,
                            visualizerReturnToPlayer: false,
                        })
                    }
                    size="xs"
                    variant="subtle"
                />
            ) : (
                <ActionIcon
                    aria-label="Expand visualizer"
                    icon="arrowUpS"
                    iconProps={{ size: 'sm' }}
                    onClick={() =>
                        setStore({
                            expanded: false,
                            visualizerExpanded: true,
                            visualizerReturnToPlayer: expanded,
                        })
                    }
                    size="xs"
                    variant="subtle"
                />
            )}
        </Group>
    );
};

const VisualizerInner = () => {
    const { webAudio } = useWebAudio();
    const isDocumentVisible = useDocumentVisible();
    const canvasRef = useRef<HTMLDivElement>(null);
    const settings = useAudioMotionSettings();
    const playbackType = usePlaybackType();
    const exclusiveMode = useVisualizerExclusiveMode();
    const coverGradient = useVisualizerCoverGradient();
    const isSmoothCurvePreset =
        settings.presetId === 'dual-mist-envelope' || settings.presetId === 'fine-line-envelope';
    const motion = useRef<AudioMotionAnalyzer | null>(null);
    const [Analyzer, setAnalyzer] = useState<null | typeof AudioMotionAnalyzer>(null);
    const playerStatus = usePlayerStatus();
    const isPlaying = playerStatus === PlayerStatus.PLAYING;
    const [idle, setIdle] = useState(!isPlaying);

    useEffect(() => {
        let isMounted = true;
        import('audiomotion-analyzer')
            .then((module) => {
                if (isMounted) setAnalyzer(() => module.default);
            })
            .catch((error) => {
                console.error('Failed to load AudioMotionAnalyzer library:', error);
            });
        return () => {
            isMounted = false;
        };
    }, []);

    const options = useMemo(() => {
        const activeGradient =
            settings.colorMode === 'cover' ? COVER_GRADIENT_NAME : settings.gradient || 'prism';
        const gradientFields =
            settings.channelLayout === 'dual-combined'
                ? {
                      gradientLeft: activeGradient,
                      gradientRight:
                          settings.colorMode === 'cover' ? COVER_GRADIENT_NAME : 'rainbow',
                  }
                : { gradient: activeGradient };

        return {
            barSpace: settings.barSpace,
            bgAlpha: 0,
            channelLayout: settings.channelLayout,
            fadePeaks: settings.fadePeaks,
            fftSize: settings.fftSize,
            fillAlpha: settings.fillAlpha,
            frequencyScale: 'log' as const,
            gravity: settings.gravity,
            ledBars: settings.ledBars,
            linearBoost: settings.linearBoost,
            lineWidth: settings.lineWidth,
            lumiBars: settings.lumiBars,
            maxFreq: settings.maxFreq,
            minFreq: settings.minFreq,
            mirror: settings.mirror,
            mode: settings.mode,
            overlay: true,
            peakFadeTime: settings.peakFadeTime,
            peakHoldTime: settings.peakHoldTime,
            peakLine: settings.peakLine,
            radial: settings.radial,
            radius: settings.radius,
            reflexAlpha: settings.reflexAlpha,
            reflexFit: settings.reflexFit,
            reflexRatio: settings.reflexRatio,
            showBgColor: false,
            showPeaks: settings.showPeaks,
            showScaleX: false,
            showScaleY: false,
            smoothing: settings.smoothing,
            weightingFilter: settings.weightingFilter,
            ...gradientFields,
        };
    }, [settings]);

    const optionsRef = useRef(options);
    optionsRef.current = options;
    const coverGradientRef = useRef(coverGradient);
    coverGradientRef.current = coverGradient;

    useEffect(() => {
        const instance = motion.current;
        if (!instance) return;
        try {
            instance.registerGradient(COVER_GRADIENT_NAME, coverGradient as any);
            if (settings.colorMode === 'cover') {
                instance.setOptions(
                    settings.channelLayout === 'dual-combined'
                        ? {
                              gradientLeft: COVER_GRADIENT_NAME,
                              gradientRight: COVER_GRADIENT_NAME,
                          }
                        : { gradient: COVER_GRADIENT_NAME },
                );
            }
        } catch (error) {
            console.error('Failed to register cover gradient:', error);
        }
    }, [coverGradient, settings.channelLayout, settings.colorMode]);

    useEffect(() => {
        const instance = motion.current;
        if (!instance) return;
        try {
            if (settings.colorMode === 'cover') {
                instance.registerGradient(COVER_GRADIENT_NAME, coverGradientRef.current as any);
            }
            instance.setOptions(options as any);
        } catch (error) {
            console.error('Failed to update AudioMotionAnalyzer options:', error);
        }
    }, [options, settings.colorMode]);

    useEffect(() => {
        if (isSmoothCurvePreset || !Analyzer || !canvasRef.current) return;
        const nodes = getVisualizerAudioNodes(webAudio, playbackType);
        const context = webAudio?.context;
        if (!context || nodes.length === 0) return;

        let instance: AudioMotionAnalyzer | null = null;
        try {
            instance = new Analyzer(canvasRef.current, {
                audioCtx: context,
                connectSpeakers: false,
            });
            instance.registerGradient(COVER_GRADIENT_NAME, coverGradientRef.current as any);
            instance.setOptions(optionsRef.current as any);
            for (const node of nodes) {
                instance.connectInput(node);
            }
            if (isDocumentVisible && !idle) {
                instance.start();
            }
        } catch (error) {
            if (!isInvalidAccessError(error)) {
                console.error('Failed to initialize AudioMotionAnalyzer:', error);
            }
            return;
        }

        motion.current = instance;
        return () => {
            try {
                instance?.disconnectInput();
                instance?.destroy();
            } catch {
                // Ignore teardown race when audio node is already detached.
            }
            motion.current = null;
        };
        // Options, coverGradient, and idle are synced via dedicated effects.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [Analyzer, exclusiveMode, isSmoothCurvePreset, playbackType, webAudio]);

    useEffect(() => {
        if (isPlaying || playbackType === PlayerType.WEB) {
            setIdle(false);
            return;
        }
        const timer = window.setTimeout(() => setIdle(true), 1200);
        return () => window.clearTimeout(timer);
    }, [isPlaying, playbackType]);

    useEffect(() => {
        const instance = motion.current;
        if (!instance) return;
        if (isDocumentVisible && !idle) {
            instance.start();
        } else {
            instance.stop();
        }
    }, [idle, isDocumentVisible]);

    if (isSmoothCurvePreset) {
        return (
            <SmoothCurveVisualizer className={styles.visualizer} coverGradient={coverGradient} />
        );
    }

    return (
        <div className={styles.visualizer} ref={canvasRef} style={{ opacity: settings.opacity }} />
    );
};

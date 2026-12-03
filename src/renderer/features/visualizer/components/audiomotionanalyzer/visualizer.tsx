import type AudioMotionAnalyzer from 'audiomotion-analyzer';

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import styles from './visualizer.module.css';

import { useVisualizerExclusiveMode } from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { getVisualizerAudioNodes } from '/@/renderer/features/player/utils/get-visualizer-audio-nodes';
import { openVisualizerSettingsModal } from '/@/renderer/features/player/utils/open-visualizer-settings-modal';
import { ComponentErrorBoundary } from '/@/renderer/features/shared/components/component-error-boundary';
import { isInvalidAccessError } from '/@/renderer/features/visualizer/native-visualizer-input';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { usePlaybackType, useSettingsStore } from '/@/renderer/store';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
} from '/@/renderer/store/full-screen-player.store';
import { usePlayerStatus } from '/@/renderer/store/player.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Group } from '/@/shared/components/group/group';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const VisualizerInner = () => {
    const { webAudio } = useWebAudio();
    const isDocumentVisible = useDocumentVisible();
    const canvasRef = useRef<HTMLDivElement>(null);
    const visualizer = useSettingsStore((store) => store.visualizer);
    const playbackType = usePlaybackType();
    const opacity = useSettingsStore((store) => store.visualizer.audiomotionanalyzer.opacity);
    const motion = useRef<AudioMotionAnalyzer | null>(null);
    const [analyzer, setAnalyzer] = useState<null | typeof AudioMotionAnalyzer>(null);
    const playerStatus = usePlayerStatus();
    const isPlaying = playerStatus === PlayerStatus.PLAYING;
    const [idle, setIdle] = useState(!isPlaying);

    useEffect(() => {
        let isMounted = true;

        const loadLibrary = async () => {
            try {
                const module = await import('audiomotion-analyzer');
                if (isMounted) {
                    setAnalyzer(() => module.default);
                }
            } catch (error) {
                console.error('Failed to load AudioMotionAnalyzer library:', error);
            }
        };

        loadLibrary();

        return () => {
            isMounted = false;
        };
    }, []);

    const options = useMemo(() => {
        if (visualizer.type !== 'audiomotionanalyzer') {
            return {};
        }

        const ama = visualizer.audiomotionanalyzer;

        const defaults = {
            bgAlpha: 0,
            showBgColor: false,
        };

        const gradients: { gradient?: string; gradientLeft?: string; gradientRight?: string } = {};

        // Use default gradient if custom gradient is selected but not yet registered
        if (ama.channelLayout === 'single') {
            gradients.gradient = ama.gradient || 'classic';
        } else {
            gradients.gradientLeft = ama.gradientLeft || 'classic';
            gradients.gradientRight = ama.gradientRight || 'classic';
        }

        return {
            ...defaults,
            ...gradients,
            alphaBars: ama.alphaBars,
            ansiBands: ama.ansiBands,
            barSpace: ama.barSpace,
            channelLayout: ama.channelLayout,
            colorMode: ama.colorMode,
            connectSpeakers: false,
            fadePeaks: ama.fadePeaks,
            fftSize: ama.fftSize,
            fillAlpha: ama.fillAlpha,
            frequencyScale: ama.frequencyScale,
            gravity: ama.gravity,
            ledBars: ama.ledBars,
            linearAmplitude: ama.linearAmplitude,
            linearBoost: ama.linearBoost,
            lineWidth: ama.lineWidth,
            loRes: ama.loRes,
            lumiBars: ama.lumiBars,
            maxDecibels: ama.maxDecibels,
            maxFPS: ama.maxFPS,
            maxFreq: ama.maxFreq,
            minDecibels: ama.minDecibels,
            minFreq: ama.minFreq,
            mirror: ama.mirror,
            mode: ama.mode,
            noteLabels: ama.noteLabels,
            outlineBars: ama.outlineBars,
            overlay: true,
            peakFadeTime: ama.peakFadeTime,
            peakHoldTime: ama.peakHoldTime,
            peakLine: ama.peakLine,
            radial: ama.radial,
            radialInvert: ama.radialInvert,
            radius: ama.radius,
            reflexAlpha: ama.reflexAlpha,
            reflexBright: ama.reflexBright,
            reflexFit: ama.reflexFit,
            reflexRatio: ama.reflexRatio,
            roundBars: ama.roundBars,
            showFPS: ama.showFPS,
            showPeaks: ama.showPeaks,
            showScaleX: ama.showScaleX,
            showScaleY: ama.showScaleY,
            smoothing: ama.smoothing,
            spinSpeed: ama.spinSpeed,
            splitGradient: ama.splitGradient,
            trueLeds: ama.trueLeds,
            volume: ama.volume,
            weightingFilter: (ama.weightingFilter || '') as any,
        };
    }, [visualizer]);

    const transformGradientForVisualizer = useCallback(
        (gradient: {
            colorStops: Array<{
                color: string;
                level?: number;
                levelEnabled?: boolean;
                pos?: number;
                positionEnabled?: boolean;
            }>;
            dir?: string;
        }): {
            colorStops: (string | { color: string; level?: number; pos?: number })[];
            dir?: string;
        } => {
            const transformedColorStops = gradient.colorStops.map((stop) => {
                // If neither position nor level is enabled, return just the color string
                if (!stop.positionEnabled && !stop.levelEnabled) {
                    return stop.color;
                }

                // Otherwise, return an object with only enabled properties
                const transformedStop: { color: string; level?: number; pos?: number } = {
                    color: stop.color,
                };

                if (stop.positionEnabled && stop.pos !== undefined) {
                    transformedStop.pos = stop.pos;
                }

                if (stop.levelEnabled && stop.level !== undefined) {
                    transformedStop.level = stop.level;
                }

                return transformedStop;
            });

            return {
                colorStops: transformedColorStops,
                ...(gradient.dir ? { dir: gradient.dir } : {}),
            };
        },
        [],
    );

    const registerCustomGradients = useCallback(
        (audioMotionInstance: AudioMotionAnalyzer) => {
            if (visualizer.type !== 'audiomotionanalyzer') {
                return;
            }

            const customGradients = visualizer.audiomotionanalyzer.customGradients || [];

            customGradients.forEach((gradient) => {
                try {
                    const gradientConfig = transformGradientForVisualizer(gradient);

                    audioMotionInstance.registerGradient(gradient.name, gradientConfig as any);
                } catch (error) {
                    console.error(`Failed to register gradient "${gradient.name}":`, error);
                }
            });
        },
        [visualizer, transformGradientForVisualizer],
    );

    const applyAnalyzerSettings = useEffectEvent((instance: AudioMotionAnalyzer) => {
        registerCustomGradients(instance);
        instance.setOptions(options);
    });

    useEffect(() => {
        if (isPlaying) {
            setIdle(false);
            return;
        }
        const timer = setTimeout(() => setIdle(true), 5000);
        return () => clearTimeout(timer);
    }, [isPlaying]);

    useEffect(() => {
        const context = webAudio?.context;
        const inputNodes = getVisualizerAudioNodes(webAudio, playbackType);
        const localPlayback = playbackType === PlayerType.WEB || playbackType === PlayerType.LOCAL;
        if (
            idle ||
            !isDocumentVisible ||
            !analyzer ||
            !context ||
            !canvasRef.current ||
            !inputNodes.length ||
            !localPlayback
        ) {
            return;
        }

        const instance = new analyzer(canvasRef.current, {
            audioCtx: context,
            connectSpeakers: false,
        });
        motion.current = instance;
        applyAnalyzerSettings(instance);
        for (const node of inputNodes) instance.connectInput(node);

        return () => {
            motion.current = null;
            try {
                instance.destroy();
            } catch (error) {
                if (!isInvalidAccessError(error)) {
                    throw error;
                }
                instance.canvas?.remove();
            }
        };
    }, [analyzer, idle, isDocumentVisible, playbackType, webAudio]);

    useEffect(() => {
        if (motion.current) applyAnalyzerSettings(motion.current);
    }, [options]);

    return <div className={styles.visualizer} ref={canvasRef} style={{ opacity }} />;
};

export const Visualizer = () => {
    const exclusiveMode = useVisualizerExclusiveMode();
    const { expanded, visualizerExpanded, visualizerReturnToPlayer } = useFullScreenPlayerStore(
        useShallow((state) => ({
            expanded: state.expanded,
            visualizerExpanded: state.visualizerExpanded,
            visualizerReturnToPlayer: state.visualizerReturnToPlayer,
        })),
    );
    const { setStore } = useFullScreenPlayerStoreActions();

    const handleToggleFullscreen = () => {
        if (visualizerExpanded) {
            setStore({
                expanded: visualizerReturnToPlayer,
                visualizerExpanded: false,
                visualizerReturnToPlayer: false,
            });
        } else {
            setStore({
                expanded: false,
                visualizerExpanded: true,
                visualizerReturnToPlayer: expanded,
            });
        }
    };

    return (
        <div className={styles.container}>
            <Group
                className={styles.iconGroup}
                gap="xs"
                pos="absolute"
                right="var(--theme-spacing-sm)"
                top="var(--theme-spacing-sm)"
            >
                <ActionIcon
                    icon={visualizerExpanded ? 'shrink' : 'expand'}
                    iconProps={{ size: 'lg' }}
                    onClick={handleToggleFullscreen}
                    variant="subtle"
                />
                <ActionIcon
                    icon="settings2"
                    iconProps={{ size: 'lg' }}
                    onClick={openVisualizerSettingsModal}
                    variant="subtle"
                />
            </Group>
            <ComponentErrorBoundary>
                <VisualizerInner key={exclusiveMode ? 'exclusive' : 'shared'} />
            </ComponentErrorBoundary>
        </div>
    );
};

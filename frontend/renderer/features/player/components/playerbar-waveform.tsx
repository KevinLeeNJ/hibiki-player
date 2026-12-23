import { useWavesurfer } from '@wavesurfer/react';
import formatDuration from 'format-duration';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

import { CustomPlayerbarSlider } from './playerbar-slider';
import styles from './playerbar-waveform.module.css';
import { bindWaveformDrag, getFiniteDuration, waveformDelayMs } from './waveform-drag';
import { cacheWebWaveform, webWaveforms } from './web-waveform-cache';

import { useSongUrl } from '/@/renderer/features/player/audio-player/hooks/use-stream-url';
import { buildWaveformCacheKey } from '/@/renderer/features/player/audio-player/waveform-cache';
import { PlayerbarSeekSlider } from '/@/renderer/features/player/components/playerbar-seek-slider';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    BarAlign,
    usePlaybackSettings,
    usePlayerbarSlider,
    usePlayerSong,
} from '/@/renderer/store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { useAppThemeColors, useColorScheme } from '/@/renderer/themes/use-app-theme';
import { Text } from '/@/shared/components/text/text';
import { getMediaVersion } from '/@/shared/lyrics/song-identity';

export const PlayerbarWaveform = () => {
    const currentSong = usePlayerSong();
    const playerbarSlider = usePlayerbarSlider();
    const containerRef = useRef<HTMLDivElement>(null);
    const audioElementRef = useRef<HTMLAudioElement | null>(null);
    if (!audioElementRef.current && typeof document !== 'undefined') {
        audioElementRef.current = document.createElement('audio');
    }
    const { mediaSeekToTimestamp } = usePlayer();
    const [isLoading, setIsLoading] = useState(true);
    const [hasError, setHasError] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [tooltipPosition, setTooltipPosition] = useState<null | { x: number; y: number }>(null);
    const [tooltipValue, setTooltipValue] = useState(0);
    const seekTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const lastSeekValueRef = useRef<null | number>(null);

    const songDuration = currentSong?.duration ? currentSong.duration / 1000 : 0;

    const cacheKey = currentSong
        ? buildWaveformCacheKey(currentSong._serverId, currentSong.id, getMediaVersion(currentSong))
        : null;

    const { transcode } = usePlaybackSettings();
    const streamUrl = useSongUrl(currentSong, true, {
        bitrate: 64,
        enabled: transcode.enabled,
        format: 'mp3',
    });

    const { color } = useAppThemeColors();
    const primaryColor = (color['--theme-colors-primary'] as string) || 'rgb(53, 116, 252)';

    const colorScheme = useColorScheme();

    const waveColor = 'rgba(96, 96, 96, 1)';
    const cursorColor = colorScheme === 'dark' ? 'rgba(255, 255, 255, 0.5)' : 'rgba(0, 0, 0, 0.5)';

    const { wavesurfer } = useWavesurfer({
        barAlign:
            playerbarSlider?.barAlign === BarAlign.CENTER ? undefined : playerbarSlider?.barAlign,
        barGap: playerbarSlider?.barGap,
        barRadius: playerbarSlider?.barRadius,
        barWidth: playerbarSlider?.barWidth,
        container: containerRef,
        cursorColor,
        cursorWidth: 2,
        fillParent: true,
        height: 18,
        interact: false,
        media: audioElementRef.current ?? undefined,
        normalize: playerbarSlider?.stretched ?? false,
        progressColor: primaryColor,
        waveColor,
    });

    // Reset loading state when stream URL changes and ensure media is muted
    useEffect(() => {
        setIsLoading(true);
        setHasError(false);
    }, [streamUrl]);

    // Handle waveform ready state
    useEffect(() => {
        if (!wavesurfer || !streamUrl || !cacheKey) return;
        const cached = webWaveforms.get(cacheKey);

        // The wavesurfer instance is shared across stream URLs, and this
        // effect subscribes before its (delayed) load actually starts. Guard
        // against events that do not belong to this effect's own load:
        // `cancelled` rejects events after the URL has moved on, and
        // `loadStarted` rejects a still-in-flight previous load's `ready`
        // (which would otherwise clear the loading state for the wrong
        // track and hide the seek bar over an empty/stale waveform).
        let cancelled = false;
        let loadStarted = false;

        const handleReady = () => {
            if (cancelled || !loadStarted) return;
            setIsLoading(false);
            setHasError(false);
            if (!cached) cacheWebWaveform(cacheKey, wavesurfer);
            const mediaElement = wavesurfer.getMediaElement();
            if (mediaElement) {
                mediaElement.muted = true;
                mediaElement.volume = 0;
            }
        };

        // A load failure previously left the waveform canvas empty with no
        // seek control (the fallback slider only showed while loading), so
        // the progress bar disappeared until the app was restarted. Surface
        // real failures so the fallback slider is rendered again. AbortError
        // is the expected outcome of a superseded load and is ignored.
        const handleError = (error?: unknown) => {
            if (cancelled || !loadStarted) return;
            if (error instanceof Error && error.name === 'AbortError') return;
            setIsLoading(false);
            setHasError(true);
        };

        wavesurfer.on('ready', handleReady);
        wavesurfer.on('error', handleError);

        const waveformTimeout = setTimeout(
            () => {
                if (cancelled) return;
                loadStarted = true;
                const load = cached
                    ? wavesurfer.load('', cached.peaks, cached.duration)
                    : wavesurfer.load(streamUrl);
                void load.catch(handleError);
            },
            cached ? 0 : waveformDelayMs(playerbarSlider?.loadingDelay),
        );

        return () => {
            cancelled = true;
            wavesurfer.un('ready', handleReady);
            wavesurfer.un('error', handleError);
            clearTimeout(waveformTimeout);
            try {
                wavesurfer.empty();
            } catch {
                // Ignore if wavesurfer is already destroyed during unmount
            }
        };
    }, [wavesurfer, streamUrl, playerbarSlider.loadingDelay, cacheKey]);

    useEffect(() => {
        return () => {
            const mediaElement = audioElementRef.current;
            if (mediaElement) {
                mediaElement.pause();
                mediaElement.removeAttribute('src');
                mediaElement.load();
                audioElementRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (!wavesurfer) return;

        // Ensure waveform never plays - it's just for visualization
        wavesurfer.setVolume(0);

        const muteMediaElement = () => {
            const mediaElement = wavesurfer.getMediaElement();
            if (mediaElement) {
                mediaElement.muted = true;
                mediaElement.volume = 0;
            }
        };

        muteMediaElement();

        const preventPlay = () => {
            wavesurfer.pause();
            muteMediaElement(); // Ensure it stays muted
        };

        wavesurfer.on('play', preventPlay);

        return () => {
            wavesurfer.un('play', preventPlay);
        };
    }, [wavesurfer]);

    // Handle drag start on waveform
    useEffect(() => {
        if (!wavesurfer || !songDuration || !containerRef.current) return;

        const unbind = bindWaveformDrag(containerRef.current, wavesurfer, {
            end(time) {
                setTooltipPosition(null);
                if (time === null) {
                    setIsDragging(false);
                    return;
                }
                mediaSeekToTimestamp(time);
                lastSeekValueRef.current = time;
                seekTimeoutRef.current = setTimeout(() => {
                    setIsDragging(false);
                    lastSeekValueRef.current = null;
                    seekTimeoutRef.current = null;
                }, 1000);
            },
            preview(time, x, y) {
                lastSeekValueRef.current = time;
                setTooltipPosition({ x, y });
                setTooltipValue(time);
            },
            start() {
                setIsDragging(true);
                if (seekTimeoutRef.current) {
                    clearTimeout(seekTimeoutRef.current);
                    seekTimeoutRef.current = null;
                }
            },
        });
        return () => {
            unbind();
            if (seekTimeoutRef.current) {
                clearTimeout(seekTimeoutRef.current);
            }
        };
    }, [wavesurfer, songDuration, mediaSeekToTimestamp]);

    // Keep progress ticks out of React. A completed seek releases the drag
    // only when playback catches up, never while the pointer is still down.
    useEffect(() => {
        if (!wavesurfer || !songDuration || isLoading || hasError) return;
        let lastSecond = -1;
        const sync = ({ timestamp }: { timestamp: number }) => {
            if (isDragging) {
                const target = lastSeekValueRef.current;
                if (
                    target !== null &&
                    seekTimeoutRef.current !== null &&
                    Math.abs(target - timestamp) < 0.5
                ) {
                    clearTimeout(seekTimeoutRef.current);
                    seekTimeoutRef.current = null;
                    lastSeekValueRef.current = null;
                    setIsDragging(false);
                    setTooltipPosition(null);
                }
                return;
            }
            const second = Math.floor(timestamp);
            const duration = getFiniteDuration(wavesurfer);
            if (second < 0 || second === lastSecond || duration <= 0) return;
            lastSecond = second;
            wavesurfer.seekTo(Math.min(1, timestamp / duration));
        };
        sync(useTimestampStoreBase.getState());
        return subscribePlayerProgress(sync);
    }, [wavesurfer, songDuration, isDragging, isLoading, hasError]);

    // Show disabled slider when there's no current song
    if (!currentSong) {
        return (
            <CustomPlayerbarSlider
                disabled
                max={100}
                min={0}
                onClick={(e) => {
                    e?.stopPropagation();
                }}
                size={6}
                value={0}
                w="100%"
            />
        );
    }

    return (
        <div
            className={styles.wavesurferContainer}
            onClick={(e) => {
                e?.stopPropagation();
            }}
            style={{ position: 'relative' }}
        >
            <motion.div
                animate={{ opacity: isLoading || hasError ? 0 : 1 }}
                className={styles.waveform}
                initial={{ opacity: 0 }}
                ref={containerRef}
                transition={{ duration: 0.2 }}
            />
            <AnimatePresence>
                {(isLoading || hasError) && (
                    <motion.div
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        initial={{ opacity: 0 }}
                        style={{
                            height: '100%',
                            left: 0,
                            position: 'absolute',
                            top: 3,
                            width: '100%',
                        }}
                        transition={{ duration: 0.2 }}
                    >
                        <PlayerbarSeekSlider max={songDuration} min={0} />
                    </motion.div>
                )}
            </AnimatePresence>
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

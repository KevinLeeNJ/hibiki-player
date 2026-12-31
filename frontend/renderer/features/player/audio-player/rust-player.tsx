import type { AudioSnapshot } from '/@/shared/backend/audio';

import { t } from 'i18next';
import { useEffect, useRef } from 'react';
import { shallow } from 'zustand/shallow';

import { publishAudioFeatures } from './audio-features';
import { usePlayerEvents } from './hooks/use-player-events';
import { getPlaybackSource, showTrialNotice } from './hooks/use-stream-url';
import {
    clearNativePlaybackClock,
    freezeNativePlaybackClock,
    nativePlaybackRunning,
    nativePlaybackTimeMs,
    resumeNativePlaybackClock,
    seekNativePlaybackClock,
    setNativePlaybackSpeed,
    subscribeNativePlaybackRunning,
    updateNativePlaybackClock,
} from './native-playback-clock';
import { audioSettings } from './rust-audio-settings';
import { BackendRestartedError, RustPlaybackSession } from './rust-playback-session';
import { replayGainTags } from './rust-replay-gain';
import { prepareTrackAnalysis } from './track-analysis';
import {
    buildWaveformCacheKey,
    hasCompleteWaveform,
    publishLiveWaveform,
    registerWaveformInstance,
    resolveWaveformCacheKey,
} from './waveform-cache';

import {
    isOnlineSong,
    ONLINE_BILI_SERVER_ID,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    PlayerbarSliderType,
    setTimestamp,
    useFullScreenPlayerStore,
    usePlayerData,
    usePlayerStore,
    useSettingsStore,
    useTimestampStoreBase,
} from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { toast } from '/@/shared/components/toast/toast';
import { getMediaVersion } from '/@/shared/lyrics/song-identity';
import { PlayerRepeat, PlayerStatus, PlayerStyle } from '/@/shared/types/types';

let requestedSongKey: string | undefined;
let fallbackForKey: string | undefined;
let preparedSongKey: string | undefined;

let session: RustPlaybackSession | undefined;
let lastLoggedUnderruns = 0;
let lastLoggedEmptyEndpoint = 0;
let lastLoggedLowPadding = 0;
let lastLoggedRecoveries = 0;
let lastLoggedGapMs = 0;
let nextUnderrunLogAt = 0;
let lastOutputSignature: string | undefined;

export function RustPlayer() {
    const { currentSong, nextSong, status } = usePlayerData();
    const settings = useAudioSettings();
    useRustSession();
    useRustTrack(currentSong);
    useRustSettings(status, settings);
    useRustControls();
    useRustPrepare(currentSong, nextSong, settings);
    useRustProgress(currentSong?._uniqueId, status);
    return null;
}

async function handleSnapshot(
    rawSnapshot: AudioSnapshot,
    source: 'heartbeat' | 'state',
    progress: {
        endedInstance: null | string;
        restarts: number;
    },
): Promise<void> {
    const current = session;
    let snapshot: AudioSnapshot | undefined;
    try {
        snapshot = current?.acceptSnapshot(rawSnapshot, source);
        if (!snapshot && current && source === 'state') {
            snapshot = await current.recoverMissedState(rawSnapshot);
        }
    } catch (error) {
        if (
            error instanceof BackendRestartedError &&
            current === session &&
            progress.restarts < 2
        ) {
            progress.restarts += 1;
            logger.warn('Rust audio backend restarted; reloading active track', {
                attempt: progress.restarts,
            });
            requestedSongKey = undefined;
            preparedSongKey = undefined;
            await loadCurrent(false);
            return;
        }
        throw error;
    }
    if (!snapshot || !current || current !== session) {
        return;
    }
    progress.restarts = 0;
    if (snapshot.instanceId !== current.activeInstanceId) {
        current.adoptCommit();
        clearNativePlaybackClock();
        requestedSongKey = preparedSongKey;
        preparedSongKey = undefined;
        // Auto-next resets the timestamp. Apply this first audible position afterwards:
        // the next heartbeat can be five seconds away, even during an overlap.
        usePlayerStore.getState().mediaAutoNext();
    }
    if (snapshot.error) {
        if (
            /unsupported|no supported|multichannel/i.test(snapshot.error) &&
            fallbackForKey !== requestedSongKey &&
            usePlayerStore.getState().getCurrentSong()?._serverType !== 'local' &&
            !isOnlineSong(usePlayerStore.getState().getCurrentSong())
        ) {
            logger.warn('Native decoder requires server transcoding');
            await loadCurrent(true, true);
            return;
        }
        setTimestamp(snapshot.position);
        throw new Error(snapshot.error);
    }
    if (snapshot.instanceId) {
        const activeSong = usePlayerStore.getState().getCurrentSong();
        if (activeSong && !resolveWaveformCacheKey(snapshot.instanceId)) {
            registerWaveformInstance(
                snapshot.instanceId,
                buildWaveformCacheKey(
                    activeSong._serverId,
                    activeSong.id,
                    getMediaVersion(activeSong),
                ),
            );
        }
    }
    if (current.takeTrialNotice(snapshot)) showTrialNotice();
    reportOutput(snapshot);
    reportUnderruns(snapshot);
    updateNativePlaybackClock(snapshot, usePlayerStore.getState().player.speed);
    setTimestamp(snapshot.position);
    if (!snapshot.ended) {
        progress.endedInstance = null;
    }
    if (
        snapshot.ended &&
        snapshot.instanceId !== progress.endedInstance &&
        usePlayerStore.getState().player.status === PlayerStatus.PLAYING
    ) {
        progress.endedInstance = snapshot.instanceId;
        usePlayerStore.getState().mediaAutoNext();
    }
}

async function loadCurrent(force = false, forceTranscode = false): Promise<void> {
    const current = session;
    const state = usePlayerStore.getState();
    const song = state.getCurrentSong();
    if (!current || !song) {
        return;
    }
    const key = `${song._serverId}/${song._uniqueId}`;
    if (!forceTranscode && requestedSongKey === key) {
        if (force) {
            const position = useTimestampStoreBase.getState().timestamp;
            seekNativePlaybackClock(position, state.player.speed);
            await current.restart(position, state.player.status !== PlayerStatus.PLAYING);
        }
        return;
    }
    requestedSongKey = key;
    fallbackForKey = forceTranscode ? key : undefined;
    clearNativePlaybackClock();
    const transcode = useSettingsStore.getState().playback.transcode;
    const durationSec = song.duration > 0 ? song.duration / 1000 : 0;
    await current.load(
        {
            duration: durationSec,
            gainDb: 0,
            loudnessKey: `${song._serverId}:${song.id}`,
            replayGain: replayGainTags(song),
            waveform: waveformOptions(song),
        },
        async () => {
            await current.configure(audioSettings());
            return getPlaybackSource(
                song,
                forceTranscode ? { ...transcode, enabled: true, format: 'flac' } : transcode,
            );
        },
        useTimestampStoreBase.getState().timestamp,
        state.player.status !== PlayerStatus.PLAYING,
        audioSettings(),
    );
}

function reportError(error: unknown): void {
    const rawMessage =
        error instanceof Error
            ? error.message
            : typeof error === 'string' && error.trim()
              ? error
              : t('error.playbackError');
    const message = rawMessage.replaceAll(/https?:\/\/[^\s"'<>]+/gi, '[redacted URL]');
    logger.error('Rust playback failed', {
        message,
    });
    clearNativePlaybackClock();
    requestedSongKey = undefined;
    preparedSongKey = undefined;
    void session
        ?.stop()
        .catch((failure: unknown) => logger.error('Rust audio stop failed', { error: failure }));
    usePlayerStore.getState().mediaPause();
    toast.error({
        id: 'audio-playback-error',
        message,
        title: t('error.playbackError'),
    });
}

function reportOutput(snapshot: AudioSnapshot): void {
    const { output, sampleRate, sourceSampleRate = 0 } = snapshot;
    if (!output?.endpointBufferFrames || !sampleRate) return;
    const { backend, endpointBufferFrames } = output;
    const signature = `${backend}/${sampleRate}/${sourceSampleRate}/${endpointBufferFrames}`;
    if (signature === lastOutputSignature) return;
    lastOutputSignature = signature;
    logger.info('Native audio output configured', {
        backend,
        endpointBufferFrames,
        endpointBufferMs: (endpointBufferFrames * 1000) / sampleRate,
        sampleRate,
        ...(sourceSampleRate ? { sourceSampleRate } : {}),
    });
}

function reportUnderruns(snapshot: AudioSnapshot): void {
    const {
        ended,
        endpointBufferEmpty = 0,
        lowEndpointPadding = 0,
        maxCallbackGapMs = 0,
        output,
        paused,
        position,
        recoveries = 0,
        sampleRate,
        sourceSampleRate = 0,
        underruns,
    } = snapshot;
    if (
        ended ||
        paused ||
        position === 0 ||
        underruns < lastLoggedUnderruns ||
        endpointBufferEmpty < lastLoggedEmptyEndpoint ||
        lowEndpointPadding < lastLoggedLowPadding ||
        recoveries < lastLoggedRecoveries
    ) {
        lastLoggedUnderruns = underruns;
        lastLoggedEmptyEndpoint = endpointBufferEmpty;
        lastLoggedLowPadding = lowEndpointPadding;
        lastLoggedRecoveries = recoveries;
        lastLoggedGapMs = maxCallbackGapMs;
        return;
    }
    const now = performance.now();
    const decodedUnderruns = underruns - lastLoggedUnderruns;
    const endpointEmpty = endpointBufferEmpty - lastLoggedEmptyEndpoint;
    const lowPadding = lowEndpointPadding - lastLoggedLowPadding;
    const recoveryCount = recoveries - lastLoggedRecoveries;
    const gapSpike = maxCallbackGapMs >= 50 && maxCallbackGapMs > lastLoggedGapMs + 5;
    if (
        (!decodedUnderruns && !endpointEmpty && !lowPadding && !recoveryCount && !gapSpike) ||
        now < nextUnderrunLogAt
    ) {
        return;
    }
    const label = decodedUnderruns
        ? 'Native playback buffer underrun'
        : endpointEmpty
          ? 'WASAPI endpoint buffer empty'
          : lowPadding
            ? 'WASAPI endpoint padding low'
            : recoveryCount
              ? 'Native audio output recovered'
              : 'WASAPI callback scheduling spike';
    logger.warn(label, {
        ...(output && { backend: output.backend }),
        endpointBufferEmpty: endpointEmpty,
        lowEndpointPadding: lowPadding,
        maxCallbackGapMs: Math.round(maxCallbackGapMs * 10) / 10,
        positionSeconds: position,
        recoveries: recoveryCount,
        sampleRate,
        ...(sourceSampleRate ? { sourceSampleRate } : {}),
        underruns: decodedUnderruns,
    });
    lastLoggedUnderruns = underruns;
    lastLoggedEmptyEndpoint = endpointBufferEmpty;
    lastLoggedLowPadding = lowEndpointPadding;
    lastLoggedRecoveries = recoveries;
    lastLoggedGapMs = maxCallbackGapMs;
    nextUnderrunLogAt = now + 5000;
}

function useAudioSettings() {
    return useSettingsStore(
        ({ playback }) => ({
            audioFadeOnStatusChange: playback.audioFadeOnStatusChange,
            compressor: playback.compressor,
            equalizer: playback.equalizer,
            mpvProperties: playback.mpvProperties,
            nativeAudioDeviceId: playback.nativeAudioDeviceId,
            preservePitch: playback.preservePitch,
        }),
        shallow,
    );
}

function useRustControls(): void {
    usePlayerEvents(
        {
            onPlayerMute: () => {
                void session?.configure(audioSettings()).catch(reportError);
            },
            onPlayerPlay: () => {
                void loadCurrent(true).catch(reportError);
            },
            onPlayerRepeated: () => {
                void loadCurrent(true).catch(reportError);
            },
            onPlayerSeekToTimestamp: ({ timestamp }) => {
                const { speed, status } = usePlayerStore.getState().player;
                seekNativePlaybackClock(timestamp, speed);
                // Queue end and stop seek to the start before they report the stop.
                if (status !== PlayerStatus.PLAYING) {
                    void session?.pause(true).catch(reportError);
                }
                void session?.seek(timestamp).catch(reportError);
            },
            onPlayerSpeed: () => {
                setNativePlaybackSpeed(usePlayerStore.getState().player.speed);
                void session?.configure(audioSettings()).catch(reportError);
            },
            onPlayerStatus: ({ status }) => {
                // Dispatch before React renders the player, queue and lyrics. A new track
                // gets its initial pause state in loadCurrent, never resume its predecessor.
                const paused = status !== PlayerStatus.PLAYING;
                if (!paused) {
                    const song = usePlayerStore.getState().getCurrentSong();
                    if (!song || requestedSongKey !== `${song._serverId}/${song._uniqueId}`) return;
                }
                void session?.pause(paused).catch(reportError);
                if (paused) freezeNativePlaybackClock();
                else resumeNativePlaybackClock();
            },
            onPlayerStop: () => {
                void session?.pause(true).catch(reportError);
            },
            onPlayerVolume: () => {
                void session?.configure(audioSettings()).catch(reportError);
            },
            onQueueCleared: () => {
                void session?.stop().catch(reportError);
            },
        },
        [],
    );
}

function useRustPrepare(
    currentSong: ReturnType<typeof usePlayerData>['currentSong'],
    nextSong: ReturnType<typeof usePlayerData>['nextSong'],
    settings: ReturnType<typeof useAudioSettings>,
): void {
    const repeat = usePlayerStore((state) => state.player.repeat);
    const pauseOnNextSongEnd = usePlayerStore((state) => state.player.pauseOnNextSongEnd);
    const prefetchEnabled = usePlayerStore(
        (state) => state.player.transitionType !== PlayerStyle.NONE,
    );
    const deviceId = settings.nativeAudioDeviceId;
    const exclusive = settings.mpvProperties.audioExclusiveMode;
    const sampleRate = settings.mpvProperties.audioSampleRateHz;
    useEffect(() => {
        const current = session;
        preparedSongKey = undefined;
        if (!current || !currentSong) {
            return;
        }
        let cancelled = false;
        const prepare = async () => {
            // "none" ends each track naturally, so prefetching the next one is wasted work.
            if (
                !nextSong ||
                repeat === PlayerRepeat.ONE ||
                pauseOnNextSongEnd ||
                !prefetchEnabled
            ) {
                await current.prepareNext(null, async () => '');
                return;
            }
            const transcode = useSettingsStore.getState().playback.transcode;
            const nextDurationSec = nextSong.duration > 0 ? nextSong.duration / 1000 : 0;
            await current.prepareNext(
                {
                    duration: nextDurationSec,
                    gainDb: 0,
                    loudnessKey: `${nextSong._serverId}:${nextSong.id}`,
                    replayGain: replayGainTags(nextSong),
                    waveform: waveformOptions(nextSong),
                },
                () => getPlaybackSource(nextSong, transcode),
            );
            if (!cancelled && current === session) {
                preparedSongKey = `${nextSong._serverId}/${nextSong._uniqueId}`;
            }
        };
        void prepare().catch((error: unknown) =>
            logger.warn('Rust queue prefetch failed', { error }),
        );
        return () => {
            cancelled = true;
        };
    }, [
        currentSong,
        nextSong,
        repeat,
        pauseOnNextSongEnd,
        prefetchEnabled,
        deviceId,
        exclusive,
        sampleRate,
    ]);
}

function useRustProgress(songId: string | undefined, status: PlayerStatus): void {
    const progressRef = useRef<{ endedInstance: null | string; restarts: number }>({
        endedInstance: null,
        restarts: 0,
    });

    useEffect(() => {
        progressRef.current = {
            endedInstance: null,
            restarts: 0,
        };
    }, [songId]);

    useEffect(() => {
        const audioBridge = getDesktopBridge()?.hostBridge?.audio;
        if (!audioBridge) {
            return undefined;
        }
        let cancelled = false;
        const unsubscribe = audioBridge.onEvent?.((event) => {
            if (cancelled) {
                return;
            }
            if (event.type === 'waveformReady') {
                const resolvedKey =
                    resolveWaveformCacheKey(event.instanceId) ??
                    (session?.activeInstanceId === event.instanceId
                        ? (() => {
                              const activeSong = usePlayerStore.getState().getCurrentSong();
                              return activeSong
                                  ? buildWaveformCacheKey(
                                        activeSong._serverId,
                                        activeSong.id,
                                        getMediaVersion(activeSong),
                                    )
                                  : undefined;
                          })()
                        : undefined);
                if (resolvedKey && !event.partial && event.features) {
                    publishAudioFeatures(resolvedKey, event.features);
                }
                if (resolvedKey && !hasCompleteWaveform(resolvedKey)) {
                    const isComplete = !event.partial;
                    publishLiveWaveform(resolvedKey, event.peaks, isComplete);
                    if (isComplete) {
                        void getDesktopBridge()
                            ?.hostBridge.waveform?.put(resolvedKey, event.peaks)
                            .catch(() => {});
                    }
                }
                return;
            }
            const source = event.type === 'positionHeartbeat' ? 'heartbeat' : 'state';
            void handleSnapshot(event.snapshot, source, progressRef.current).catch(
                (error: unknown) => {
                    if (!cancelled) {
                        reportError(error);
                    }
                },
            );
        });
        return () => {
            cancelled = true;
            unsubscribe?.();
        };
    }, []);

    useEffect(() => {
        if (status !== PlayerStatus.PLAYING) {
            return;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        let lastTimeMs: number | undefined;
        const syncLocalTimestamp = () => {
            const timeMs = nativePlaybackTimeMs();
            const { speed } = usePlayerStore.getState().player;
            // Align the label with media seconds even when a track starts between ticks.
            const delay =
                timeMs === undefined || timeMs === lastTimeMs || speed <= 0
                    ? 1000
                    : Math.min(1000, Math.max(16, Math.ceil((1000 - (timeMs % 1000)) / speed)));
            lastTimeMs = timeMs;
            timer = setTimeout(syncLocalTimestamp, delay);
            if (timeMs !== undefined) setTimestamp(timeMs / 1000);
        };
        const updateTimer = () => {
            clearTimeout(timer);
            lastTimeMs = undefined;
            if (nativePlaybackRunning()) syncLocalTimestamp();
        };
        updateTimer();
        const unsubscribe = subscribeNativePlaybackRunning(updateTimer);
        return () => {
            unsubscribe();
            clearTimeout(timer);
        };
    }, [status]);
}

function useRustSession(): void {
    useEffect(() => {
        const audioBridge = getDesktopBridge()?.hostBridge?.audio;
        if (!audioBridge) {
            return undefined;
        }
        const current = new RustPlaybackSession(audioBridge);
        session = current;
        requestedSongKey = undefined;
        preparedSongKey = undefined;
        lastLoggedUnderruns = 0;
        lastLoggedEmptyEndpoint = 0;
        lastLoggedLowPadding = 0;
        lastLoggedRecoveries = 0;
        lastLoggedGapMs = 0;
        nextUnderrunLogAt = 0;
        lastOutputSignature = undefined;
        return () => {
            clearNativePlaybackClock();
            if (session === current) {
                session = undefined;
            }
            void current
                .dispose()
                .catch((error: unknown) => logger.error('Rust player cleanup failed', { error }));
        };
    }, []);
}

function useRustSettings(
    status: PlayerStatus,
    settings: ReturnType<typeof useAudioSettings>,
): void {
    // Transition fields live in the player store, not the settings store; without them in the
    // deps a mid-playback style/duration change would never reach the engine's configure.
    const transitionKey = usePlayerStore(
        (state) =>
            `${state.player.transitionType}|${state.player.crossfadeDuration}|${state.player.crossfadeStyle}`,
    );
    useEffect(() => {
        if (status === PlayerStatus.PLAYING && !requestedSongKey) {
            // A terminal backend error releases the stream while the UI keeps the selected song.
            void loadCurrent().catch(reportError);
        }
    }, [status]);
    useEffect(() => {
        void session?.configure(audioSettings()).catch(reportError);
    }, [settings, transitionKey]);
}

function useRustTrack(song: ReturnType<typeof usePlayerData>['currentSong']): void {
    useEffect(() => {
        if (song) {
            void loadCurrent().catch(reportError);
        } else {
            clearNativePlaybackClock();
            requestedSongKey = undefined;
            preparedSongKey = undefined;
            void session?.stop().catch(reportError);
        }
    }, [song]);
}

function waveformOptions(song: NonNullable<ReturnType<typeof usePlayerData>['currentSong']>) {
    const key = buildWaveformCacheKey(song._serverId, song.id, getMediaVersion(song));
    const { autoDJ, general } = useSettingsStore.getState();
    const smart = usePlayerStore.getState().player.transitionType === PlayerStyle.SMART;
    const lyrics = song._serverId === ONLINE_BILI_SERVER_ID;
    const recommend =
        !isOnlineSong(song) &&
        (useFullScreenPlayerStore.getState().expanded ||
            (autoDJ?.enabled &&
                (autoDJ.mode === 'albums' ? autoDJ.albumStrategy : autoDJ.songStrategy) !==
                    'library_random'));
    const waveform = general.playerbarSlider?.type === PlayerbarSliderType.WAVEFORM;
    const preview = prepareTrackAnalysis(key, {
        durationMs: song.duration,
        lyrics,
        recommend,
        smart,
        waveform,
    });
    return { key, preview };
}

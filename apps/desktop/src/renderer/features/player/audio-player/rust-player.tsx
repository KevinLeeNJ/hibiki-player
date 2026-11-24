import type { AudioSnapshot } from '/@/shared/backend/audio';

import { t } from 'i18next';
import { useEffect } from 'react';

import { usePlayerEvents } from './hooks/use-player-events';
import { getSongUrl } from './hooks/use-stream-url';
import { initializeNativeDevice } from './native-device';
import {
    clearNativePlaybackClock,
    freezeNativePlaybackClock,
    seekNativePlaybackClock,
    updateNativePlaybackClock,
} from './native-playback-clock';
import { audioSettings } from './rust-audio-settings';
import { RustPlaybackSession } from './rust-playback-session';
import { replayGainTags } from './rust-replay-gain';

import {
    setTimestamp,
    usePlaybackSettings,
    usePlayerData,
    usePlayerStore,
    useSettingsStore,
    useTimestampStoreBase,
} from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { toast } from '/@/shared/components/toast/toast';
import { PlayerRepeat, PlayerStatus, PlayerStyle } from '/@/shared/types/types';

let requestedSongKey: string | undefined;
let fallbackForKey: string | undefined;
let preparedSongKey: string | undefined;

let session: RustPlaybackSession | undefined;
let lastLoggedUnderruns = 0;
let lastLoggedEmptyEndpoint = 0;
let nextUnderrunLogAt = 0;
let lastOutputSignature: string | undefined;

export function RustPlayer() {
    const { currentSong, nextSong, status } = usePlayerData();
    const settings = usePlaybackSettings();
    useRustSession();
    useRustTrack(currentSong);
    useRustSettings(status, settings);
    useRustControls();
    useRustPrepare(currentSong, nextSong, settings);
    useRustProgress(currentSong?._uniqueId);
    return null;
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
    await current.load(
        { duration: song.duration, gainDb: 0, replayGain: replayGainTags(song) },
        async () => {
            await initializeNativeDevice();
            await current.configure(audioSettings());
            return getSongUrl(
                song,
                forceTranscode ? { ...transcode, enabled: true, format: 'flac' } : transcode,
                true,
            );
        },
        useTimestampStoreBase.getState().timestamp,
        state.player.status !== PlayerStatus.PLAYING,
        audioSettings(),
    );
}

function reportError(error: unknown): void {
    const message = error instanceof Error ? error.message : t('error.playbackError');
    logger.error('Rust playback failed', {
        message: message.replaceAll(/https?:\/\/[^\s"'<>]+/gi, '[redacted URL]'),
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
    const { output, sampleRate } = snapshot;
    if (!output?.endpointBufferFrames || !sampleRate) return;
    const { backend, endpointBufferFrames } = output;
    const signature = `${backend}/${sampleRate}/${endpointBufferFrames}`;
    if (signature === lastOutputSignature) return;
    lastOutputSignature = signature;
    logger.info('Native audio output configured', {
        backend,
        endpointBufferFrames,
        endpointBufferMs: (endpointBufferFrames * 1000) / sampleRate,
        sampleRate,
    });
}

function reportUnderruns(snapshot: AudioSnapshot): void {
    const {
        ended,
        endpointBufferEmpty = 0,
        output,
        paused,
        position,
        sampleRate,
        underruns,
    } = snapshot;
    if (
        ended ||
        paused ||
        position === 0 ||
        underruns < lastLoggedUnderruns ||
        endpointBufferEmpty < lastLoggedEmptyEndpoint
    ) {
        lastLoggedUnderruns = underruns;
        lastLoggedEmptyEndpoint = endpointBufferEmpty;
        return;
    }
    const now = performance.now();
    const decodedUnderruns = underruns - lastLoggedUnderruns;
    const endpointEmpty = endpointBufferEmpty - lastLoggedEmptyEndpoint;
    if ((!decodedUnderruns && !endpointEmpty) || now < nextUnderrunLogAt) {
        return;
    }
    logger.warn(
        decodedUnderruns ? 'Native playback buffer underrun' : 'WASAPI endpoint buffer empty',
        {
            ...(output && { backend: output.backend }),
            endpointBufferEmpty: endpointEmpty,
            positionSeconds: position,
            sampleRate,
            underruns: decodedUnderruns,
        },
    );
    lastLoggedUnderruns = underruns;
    lastLoggedEmptyEndpoint = endpointBufferEmpty;
    nextUnderrunLogAt = now + 5000;
}

async function updateProgress(progress: { endedInstance: null | string }): Promise<void> {
    const current = session;
    const snapshot = await current?.poll();
    if (!snapshot || !current || current !== session) {
        return;
    }
    if (snapshot.instanceId !== current.activeInstanceId) {
        current.adoptCommit();
        clearNativePlaybackClock();
        requestedSongKey = preparedSongKey;
        preparedSongKey = undefined;
        usePlayerStore.getState().mediaAutoNext();
        return;
    }
    if (snapshot.error) {
        if (
            /unsupported|no supported|multichannel/i.test(snapshot.error) &&
            fallbackForKey !== requestedSongKey
        ) {
            logger.warn('Native decoder requires server transcoding');
            await loadCurrent(true, true);
            return;
        }
        setTimestamp(snapshot.position);
        throw new Error(snapshot.error);
    }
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
                void session?.configure(audioSettings()).catch(reportError);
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
    settings: ReturnType<typeof usePlaybackSettings>,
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
            await current.prepareNext(
                { duration: nextSong.duration, gainDb: 0, replayGain: replayGainTags(nextSong) },
                () => getSongUrl(nextSong, transcode, true),
            );
            preparedSongKey = `${nextSong._serverId}/${nextSong._uniqueId}`;
        };
        void prepare().catch((error: unknown) =>
            logger.warn('Rust queue prefetch failed', { error }),
        );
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

function useRustProgress(songId: string | undefined): void {
    useEffect(() => {
        let cancelled = false;
        let pending = false;
        const progress: { endedInstance: null | string } = { endedInstance: null };
        const timer = setInterval(() => {
            if (cancelled || pending) {
                return;
            }
            pending = true;
            void updateProgress(progress)
                .catch((error: unknown) => {
                    if (!cancelled) {
                        reportError(error);
                    }
                })
                .finally(() => {
                    pending = false;
                });
        }, 100);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [songId]);
}

function useRustSession(): void {
    useEffect(() => {
        const current = new RustPlaybackSession(window.api.hostBridge.audio);
        session = current;
        requestedSongKey = undefined;
        preparedSongKey = undefined;
        lastLoggedUnderruns = 0;
        lastLoggedEmptyEndpoint = 0;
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
    settings: ReturnType<typeof usePlaybackSettings>,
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
            return;
        }
        if (status !== PlayerStatus.PLAYING) {
            freezeNativePlaybackClock();
        }
        void session?.pause(status !== PlayerStatus.PLAYING).catch(reportError);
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
            void session?.stop().catch(reportError);
        }
    }, [song]);
}

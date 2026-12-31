import React, { useCallback, useEffect, useRef } from 'react';

import { useScrobbleReporter } from './scrobble-reporter';
import { classifyScrobbleTrack, reportStreamingScrobble } from './streaming-scrobble-reporter';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import {
    getServerById,
    publishScrobbleDebug,
    ScrobbleMinimumMode,
    useAppStore,
    usePlaybackSettings,
    usePlayerSong,
    usePlayerSpeed,
    usePlayerStore,
    useSettingsStore,
    useTimestampStoreBase,
} from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { hasFeature } from '/@/shared/api/utils';
import { LibraryItem, QueueSong, ServerType } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { PlayerStatus } from '/@/shared/types/types';

type ScrobbleManualHandlers = {
    forceSubmitScrobble: () => void;
    resetListenedState: () => void;
};

let scrobbleManualHandlers: null | ScrobbleManualHandlers = null;

export const registerScrobbleManualHandlers = (next: null | ScrobbleManualHandlers) => {
    scrobbleManualHandlers = next;
};

export const invokeScrobbleForceSubmit = () => {
    scrobbleManualHandlers?.forceSubmitScrobble();
};

export const invokeScrobbleResetListenedState = () => {
    scrobbleManualHandlers?.resetListenedState();
};

// Count only consecutive playback samples. Seeks re-baseline the sample
// without adding the jump, and returning to the intro starts a new listen.
const SCROBBLE_TRACK_BEGIN_SEC = 5;

// Min previous position (seconds) to treat a jump to the start as a full restart.
const SCROBBLE_RESTART_PREVIOUS_MIN_SEC = 10;

// Max seconds between timestamp samples to count as continuous play (above poll interval, below a teleport).
const MAX_LISTEN_DELTA_SEC = 5;

const newListen = (sample: null | number = null) => ({
    lastProgress: 0,
    listenedMs: 0,
    sample,
    submitted: false,
});

export const useScrobble = () => {
    const scrobbleSettings = usePlaybackSettings().scrobble;
    const isLibraryScrobbleEnabled = Boolean(scrobbleSettings?.enabled);
    const isStreamingScrobbleEnabled = Boolean(
        scrobbleSettings?.streamingEnabled ?? scrobbleSettings?.enabled,
    );
    const isPrivateModeEnabled = useAppStore((state) => state.privateMode);
    const currentSong = usePlayerSong();
    const { report, submit } = useScrobbleReporter(usePlayerSpeed());

    const imageUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageUrl,
        itemType: LibraryItem.SONG,
        type: 'itemCard',
    });

    const imageUrlRef = useRef<null | string | undefined>(imageUrl);
    const listen = useRef(newListen());
    const thresholds = useRef(scrobbleSettings);
    const previousSongRef = useRef<QueueSong | undefined>(undefined);
    const stopPositionRef = useRef<number>(0);
    const stoppedSongIdRef = useRef<string | undefined>(undefined);
    const lastSeekEventRef = useRef<number>(0);
    const songChangeTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const notifyTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => {
        imageUrlRef.current = imageUrl;
    }, [imageUrl]);

    useEffect(() => {
        thresholds.current = scrobbleSettings;
    }, [scrobbleSettings]);

    const isEligible = useCallback((durationMs: number) => {
        const settings = thresholds.current;
        const { listenedMs } = listen.current;
        const percent = durationMs ? (listenedMs / durationMs) * 100 : 0;
        const byPercent = percent >= (settings?.scrobbleAtPercentage ?? 75);
        const byDuration = listenedMs >= (settings?.scrobbleAtDuration ?? 0) * 1000;
        if (settings?.minimumMode === ScrobbleMinimumMode.PERCENTAGE) return byPercent;
        if (settings?.minimumMode === ScrobbleMinimumMode.SECONDS) return byDuration;
        return byPercent || byDuration;
    }, []);

    const flushScrobbleDebug = useCallback(() => {
        const song = usePlayerStore.getState().getCurrentSong();
        const status = usePlayerStore.getState().player.status;
        const positionSec = useTimestampStoreBase.getState().timestamp;
        const trackDurationMs = song?.duration ?? 0;

        const eligibilityMet = Boolean(song?.id && isEligible(trackDurationMs));

        publishScrobbleDebug({
            eligibilityMet,
            lastListenSampleTimeSec: listen.current.sample,
            listenedMs: listen.current.listenedMs,
            playerStatus: status,
            positionSec,
            songId: song?.id,
            songName: song?.name,
            submitted: listen.current.submitted,
            targetDurationSec: thresholds.current?.scrobbleAtDuration ?? 0,
            targetPercentage: thresholds.current?.scrobbleAtPercentage ?? 75,
            trackDurationMs,
        });
    }, [isEligible]);

    const handleScrobbleFromProgress = useCallback(
        (properties: { timestamp: number }, prev: { timestamp: number }) => {
            if (isPrivateModeEnabled) return;

            const currentSong = usePlayerStore.getState().getCurrentSong();
            if (!currentSong?.id) {
                return;
            }

            const kind = classifyScrobbleTrack(currentSong);
            const trackLocalStats = kind === 'local';
            const trackRemote = kind === 'remote' && isLibraryScrobbleEnabled;
            const trackStreaming = isStreamingScrobbleEnabled;
            if (!trackLocalStats && !trackRemote && !trackStreaming) {
                return;
            }

            const isJellyfinResumable =
                currentSong._serverType === ServerType.JELLYFIN && currentSong.isResumable;
            const currentStatus = usePlayerStore.getState().player.status;
            const currentTime = properties.timestamp;
            const previousTime = prev.timestamp;

            if (currentStatus !== PlayerStatus.PLAYING) {
                listen.current.sample = currentTime;
                return;
            }

            // Detect song restart: when timestamp resets to near 0 and was playing past the intro
            if (
                currentTime < previousTime &&
                currentTime < SCROBBLE_TRACK_BEGIN_SEC &&
                previousTime >= SCROBBLE_RESTART_PREVIOUS_MIN_SEC
            ) {
                listen.current = newListen();
                publishScrobbleDebug({
                    streamingError: undefined,
                    streamingResults: [],
                    streamingSyncing: false,
                });
                return;
            }

            const { sample } = listen.current;
            const delta = currentTime - (sample ?? previousTime);
            if (
                sample !== null &&
                currentTime < SCROBBLE_TRACK_BEGIN_SEC &&
                sample >= SCROBBLE_TRACK_BEGIN_SEC
            ) {
                listen.current = newListen(currentTime);
            } else {
                if (delta > 0 && delta <= MAX_LISTEN_DELTA_SEC)
                    listen.current.listenedMs += delta * 1000;
                listen.current.sample = currentTime;
            }

            if (
                trackRemote &&
                isJellyfinResumable &&
                currentTime - listen.current.lastProgress >= 10
            ) {
                report(currentSong, 'timeupdate', currentTime);
                listen.current.lastProgress = currentTime;
            }

            if (!listen.current.submitted && isEligible(currentSong.duration)) {
                if (trackLocalStats || trackRemote) {
                    submit(currentSong, 'from listened time');
                }
                if (trackStreaming) {
                    reportStreamingScrobble(currentSong, listen.current.listenedMs);
                }
                listen.current.submitted = true;
            }
        },
        [
            isLibraryScrobbleEnabled,
            isStreamingScrobbleEnabled,
            isPrivateModeEnabled,
            report,
            submit,
            isEligible,
        ],
    );

    const handleScrobbleFromSongChange = useCallback(
        (
            properties: { index: number; song: QueueSong | undefined },
            prev: { index: number; song: QueueSong | undefined },
        ) => {
            const currentSong = properties.song;
            const previousSong = previousSongRef.current;
            const previousPositionSec = stopPositionRef.current;

            // Handle notifications
            if (scrobbleSettings?.notify && currentSong?.id) {
                clearTimeout(notifyTimeoutRef.current);
                notifyTimeoutRef.current = setTimeout(() => {
                    if (
                        currentSong._uniqueId !== previousSong?._uniqueId ||
                        properties.index !== prev.index
                    ) {
                        const artists =
                            currentSong.artists?.length > 0
                                ? currentSong.artists.map((artist) => artist.name).join(' · ')
                                : currentSong.artistName;

                        try {
                            new Notification(`${currentSong.name}`, {
                                body: `${artists}\n${currentSong.album}`,
                                icon: imageUrlRef.current || undefined,
                                silent: true,
                            });
                        } catch (error) {
                            logger.error('an error occurred while sending a desktop notification', {
                                error: error as Error,
                            });
                        }
                    }
                }, 1000);
            }

            if (isPrivateModeEnabled) {
                previousSongRef.current = currentSong;
                stopPositionRef.current = 0;
                listen.current.listenedMs = 0;
                listen.current.sample = null;
                flushScrobbleDebug();
                return;
            }

            listen.current = newListen();
            publishScrobbleDebug({
                streamingError: undefined,
                streamingResults: [],
                streamingSyncing: false,
            });

            // Use a timeout to prevent spamming the server when switching songs quickly
            clearTimeout(songChangeTimeoutRef.current);
            if (isLibraryScrobbleEnabled) {
                songChangeTimeoutRef.current = setTimeout(() => {
                    const currentStatus = usePlayerStore.getState().player.status;

                    // Jellyfin does not need a stop event when advancing to another song,
                    // except for resumable media where the position is stored server-side.
                    const skipStopScrobble =
                        classifyScrobbleTrack(previousSong) !== 'remote' ||
                        (previousSong?._serverType === ServerType.JELLYFIN &&
                            !previousSong.isResumable);

                    // Send stop first to avoid Jellyfin clearing the now-playing report for the new song
                    if (previousSong?.id && !skipStopScrobble) {
                        report(previousSong, 'stop', previousPositionSec);
                    }

                    // Send start scrobble when song changes and the new song is playing
                    if (
                        currentStatus === PlayerStatus.PLAYING &&
                        currentSong?.id &&
                        classifyScrobbleTrack(currentSong) === 'remote'
                    ) {
                        report(currentSong, 'start', 0);
                    }
                }, 2000);
            }

            previousSongRef.current = currentSong;
            stopPositionRef.current = 0;
            flushScrobbleDebug();
        },
        [
            scrobbleSettings?.notify,
            isLibraryScrobbleEnabled,
            isPrivateModeEnabled,
            flushScrobbleDebug,
            report,
        ],
    );

    const handleScrobbleFromSeek = useCallback(
        (properties: { timestamp: number }) => {
            if (isPrivateModeEnabled) {
                return;
            }

            const currentSong = usePlayerStore.getState().getCurrentSong();
            const serverId = currentSong?._serverId;
            const server = getServerById(serverId);
            const hasPlaybackReport = hasFeature(server, ServerFeature.REPORT_PLAYBACK);

            if (!currentSong?.id) {
                return;
            }

            const sampleBeforeSeek = listen.current.sample;
            listen.current.sample = properties.timestamp;

            if (
                properties.timestamp < SCROBBLE_TRACK_BEGIN_SEC &&
                (sampleBeforeSeek === null || sampleBeforeSeek >= SCROBBLE_TRACK_BEGIN_SEC)
            ) {
                listen.current = newListen(properties.timestamp);
                publishScrobbleDebug({
                    streamingError: undefined,
                    streamingResults: [],
                    streamingSyncing: false,
                });
            }

            // Position scrobbles are only relevant for Jellyfin
            if (
                !isLibraryScrobbleEnabled ||
                classifyScrobbleTrack(currentSong) !== 'remote' ||
                !hasPlaybackReport
            ) {
                flushScrobbleDebug();
                return;
            }

            const now = Date.now();
            const timeSinceLastSeek = now - lastSeekEventRef.current;

            // Only allow seek scrobble once per second
            if (timeSinceLastSeek < 1000) {
                flushScrobbleDebug();
                return;
            }

            listen.current.lastProgress = properties.timestamp;
            lastSeekEventRef.current = now;

            const currentStatus = usePlayerStore.getState().player.status;

            // Stop resets seek position; the stop event is reported by handleScrobbleFromStatus.
            if (currentStatus === PlayerStatus.STOPPED) {
                flushScrobbleDebug();
                return;
            }

            report(
                currentSong,
                currentStatus === PlayerStatus.PLAYING ? 'unpause' : 'pause',
                properties.timestamp,
                'seek',
            );
            flushScrobbleDebug();
        },
        [isLibraryScrobbleEnabled, isPrivateModeEnabled, report, flushScrobbleDebug],
    );

    const handleScrobbleFromStatus = useCallback(
        (properties: { status: PlayerStatus }, prev: { status: PlayerStatus }) => {
            if (!isLibraryScrobbleEnabled || isPrivateModeEnabled) {
                return;
            }

            const currentSong = usePlayerStore.getState().getCurrentSong();
            const serverId = currentSong?._serverId;
            const server = getServerById(serverId);
            const hasPlaybackReport = hasFeature(server, ServerFeature.REPORT_PLAYBACK);

            if (!currentSong?.id || classifyScrobbleTrack(currentSong) !== 'remote') {
                return;
            }

            // Only apply to Jellyfin controller scrobble
            if (!hasPlaybackReport) {
                return;
            }

            const currentTimestamp = useTimestampStoreBase.getState().timestamp;

            // Send pause event when status changes to paused
            if (properties.status === PlayerStatus.PAUSED && prev.status === PlayerStatus.PLAYING) {
                report(currentSong, 'pause', currentTimestamp);
            }

            // Send unpause event when status changes to playing (from paused)
            if (properties.status === PlayerStatus.PLAYING && prev.status === PlayerStatus.PAUSED) {
                report(currentSong, 'unpause', currentTimestamp);
            }

            // Send start event when resuming the same song that was stopped.
            if (
                properties.status === PlayerStatus.PLAYING &&
                prev.status === PlayerStatus.STOPPED &&
                stoppedSongIdRef.current === currentSong._uniqueId
            ) {
                stoppedSongIdRef.current = undefined;
                report(currentSong, 'start', currentTimestamp);
            }

            // Send stop event when status changes to stopped (from an active state)
            if (
                properties.status === PlayerStatus.STOPPED &&
                prev.status !== PlayerStatus.STOPPED
            ) {
                stoppedSongIdRef.current = currentSong._uniqueId;
                report(currentSong, 'stop', currentTimestamp);
            }

            flushScrobbleDebug();
        },
        [isLibraryScrobbleEnabled, isPrivateModeEnabled, flushScrobbleDebug, report],
    );

    const handleScrobbleFromRepeat = useCallback(() => {
        if (isPrivateModeEnabled) {
            return;
        }

        const currentSong = usePlayerStore.getState().getCurrentSong();
        const currentStatus = usePlayerStore.getState().player.status;

        if (currentStatus !== PlayerStatus.PLAYING || !currentSong?.id) {
            return;
        }

        listen.current = newListen();
        stopPositionRef.current = 0;
        publishScrobbleDebug({
            streamingError: undefined,
            streamingResults: [],
            streamingSyncing: false,
        });

        if (isLibraryScrobbleEnabled && classifyScrobbleTrack(currentSong) === 'remote') {
            report(currentSong, 'start', 0, 'from repeat');
        }
        flushScrobbleDebug();
    }, [isLibraryScrobbleEnabled, isPrivateModeEnabled, report, flushScrobbleDebug]);

    // Keep the last playback position for the previous track’s stop report.
    const handleProgressUpdate = useCallback(
        (properties: { timestamp: number }, prev: { timestamp: number }) => {
            // Preserve last playback position when the playhead resets to the start
            // (song change can fire after progress already reports 0 for the new track).
            if (
                properties.timestamp < SCROBBLE_TRACK_BEGIN_SEC &&
                prev.timestamp >= SCROBBLE_TRACK_BEGIN_SEC
            ) {
                stopPositionRef.current = prev.timestamp;
            } else {
                stopPositionRef.current = properties.timestamp;
            }

            handleScrobbleFromProgress(properties, prev);
            flushScrobbleDebug();
        },
        [flushScrobbleDebug, handleScrobbleFromProgress],
    );

    useEffect(() => {
        registerScrobbleManualHandlers({
            forceSubmitScrobble: () => {
                if (isPrivateModeEnabled) {
                    return;
                }

                const song = usePlayerStore.getState().getCurrentSong();
                if (!song?.id) {
                    return;
                }

                const kind = classifyScrobbleTrack(song);
                const submitLibrary =
                    kind === 'local' || (kind === 'remote' && isLibraryScrobbleEnabled);
                if (!submitLibrary && !isStreamingScrobbleEnabled) {
                    return;
                }

                if (submitLibrary) {
                    submit(song, 'forced from UI');
                }
                if (isStreamingScrobbleEnabled) {
                    reportStreamingScrobble(song, listen.current.listenedMs);
                }

                listen.current.submitted = true;
                flushScrobbleDebug();
            },
            resetListenedState: () => {
                if (isPrivateModeEnabled) {
                    return;
                }

                const song = usePlayerStore.getState().getCurrentSong();
                if (!song?.id) {
                    return;
                }

                listen.current = newListen(useTimestampStoreBase.getState().timestamp);
                publishScrobbleDebug({
                    streamingError: undefined,
                    streamingResults: [],
                    streamingSyncing: false,
                });
                flushScrobbleDebug();
            },
        });

        return () => registerScrobbleManualHandlers(null);
    }, [
        flushScrobbleDebug,
        isLibraryScrobbleEnabled,
        isPrivateModeEnabled,
        isStreamingScrobbleEnabled,
        submit,
    ]);

    usePlayerEvents(
        {
            onCurrentSongChange: handleScrobbleFromSongChange,
            onPlayerProgress: handleProgressUpdate,
            onPlayerRepeated: handleScrobbleFromRepeat,
            onPlayerSeekToTimestamp: handleScrobbleFromSeek,
            onPlayerStatus: handleScrobbleFromStatus,
        },
        [
            handleScrobbleFromSongChange,
            handleProgressUpdate,
            handleScrobbleFromRepeat,
            handleScrobbleFromSeek,
            handleScrobbleFromStatus,
        ],
    );
};

const ScrobbleHookInner = () => {
    useScrobble();
    return null;
};

export const ScrobbleHook = () => {
    const isNotifyEnabled = useSettingsStore((state) => state.playback.scrobble.notify);
    const privateMode = useAppStore((state) => state.privateMode);

    if (privateMode && !isNotifyEnabled) {
        return null;
    }

    return React.createElement(ScrobbleHookInner);
};

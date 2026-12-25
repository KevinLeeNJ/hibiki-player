import type { PlaybackEventType } from '/@/shared/backend/recommendation';

import { nanoid } from 'nanoid/non-secure';
import { useCallback, useRef } from 'react';

import { enrichSongGenreOnDemand } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import {
    analyzeRemoteTrackOpportunistic,
    isCloudRecommendationServer,
} from '/@/renderer/features/recommendation/remote-clap-analyzer';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useAppStore, useAuthStore, usePlayerStore } from '/@/renderer/store';
import { type QueueSong, ServerType } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

const COMPLETE_MIN_MS = 240_000;
const COMPLETE_MIN_RATIO = 0.8;
const SKIP_EARLY_HARD_MS = 15_000;
const SKIP_EARLY_SOFT_MS = 30_000;
const SKIP_EARLY_SOFT_RATIO = 0.15;
const MAX_DELTA_SEC = 5;
const SESSION_GAP_MS = 30 * 60 * 1000;

export function classifyPlaybackEvent(
    playedMs: number,
    durationMs: number,
    repeated = false,
): null | PlaybackEventType {
    if (repeated) return 'repeat';
    if (playedMs <= 0) return null;
    const ratio = durationMs > 0 ? playedMs / durationMs : 0;
    if (playedMs >= COMPLETE_MIN_MS || (durationMs > 0 && ratio >= COMPLETE_MIN_RATIO)) {
        return 'complete';
    }
    if (
        playedMs < SKIP_EARLY_HARD_MS ||
        (playedMs < SKIP_EARLY_SOFT_MS && durationMs > 0 && ratio < SKIP_EARLY_SOFT_RATIO)
    ) {
        return 'skip_early';
    }
    return 'skip';
}

const TRACKABLE_SERVER_TYPES = new Set<ServerType>([
    ServerType.JELLYFIN,
    ServerType.LOCAL,
    ServerType.NAVIDROME,
    ServerType.SUBSONIC,
]);

function isTrackableLibrarySong(song: QueueSong | undefined): song is QueueSong {
    return Boolean(
        song?.id &&
        song._serverId &&
        TRACKABLE_SERVER_TYPES.has(song._serverType) &&
        !isOnlineSong(song),
    );
}

export const usePlaybackEventTracker = () => {
    const privateMode = useAppStore((state) => state.privateMode);
    const activeSongRef = useRef<QueueSong | undefined>(undefined);
    const playedMsRef = useRef(0);
    const lastSampleSecRef = useRef<null | number>(null);
    const sessionRef = useRef<{ id: string; lastActivityMs: number }>({
        id: '',
        lastActivityMs: 0,
    });

    const getSessionId = useCallback((nowMs: number) => {
        if (!sessionRef.current.id || nowMs - sessionRef.current.lastActivityMs > SESSION_GAP_MS) {
            sessionRef.current = { id: nanoid(), lastActivityMs: nowMs };
        } else {
            sessionRef.current.lastActivityMs = nowMs;
        }
        return sessionRef.current.id;
    }, []);

    const reportEvent = useCallback(
        (song: QueueSong | undefined, playedMs: number, repeated = false) => {
            if (privateMode || !isTrackableLibrarySong(song)) return;
            const bridge = getDesktopBridge()?.hostBridge?.recommendation;
            if (!bridge) return;
            const durationMs = Math.max(0, Math.round(song.duration ?? 0));
            const clampedPlayedMs = Math.max(0, Math.round(playedMs));
            const eventType = classifyPlaybackEvent(clampedPlayedMs, durationMs, repeated);
            if (!eventType) return;
            const nowMs = Date.now();
            void bridge
                .recordPlaybackEvent({
                    createdAt: nowMs,
                    durationMs,
                    eventType,
                    libraryId: song._serverId,
                    playedMs: clampedPlayedMs,
                    sessionId: getSessionId(nowMs),
                    trackId: song.id,
                })
                .catch(() => {});
        },
        [getSessionId, privateMode],
    );

    const handleProgress = useCallback(
        (properties: { timestamp: number }, prev: { timestamp: number }) => {
            if (privateMode) return;
            const status = usePlayerStore.getState().player.status;
            const currentTime = properties.timestamp;
            if (status !== PlayerStatus.PLAYING) {
                lastSampleSecRef.current = currentTime;
                return;
            }
            const delta = currentTime - (lastSampleSecRef.current ?? prev.timestamp);
            if (delta > 0 && delta <= MAX_DELTA_SEC) {
                playedMsRef.current += delta * 1000;
            }
            lastSampleSecRef.current = currentTime;
        },
        [privateMode],
    );

    const handleSongChange = useCallback(
        (properties: { song: QueueSong | undefined }) => {
            if (activeSongRef.current) {
                reportEvent(activeSongRef.current, playedMsRef.current, false);
            }
            activeSongRef.current = properties.song;
            playedMsRef.current = 0;
            lastSampleSecRef.current = null;

            const nextSong = properties.song;
            if (!privateMode && isTrackableLibrarySong(nextSong)) {
                void enrichSongGenreOnDemand(nextSong);
                if (nextSong._serverType !== ServerType.LOCAL) {
                    const currentServer = useAuthStore.getState().currentServer;
                    if (
                        currentServer &&
                        currentServer.id === nextSong._serverId &&
                        isCloudRecommendationServer(currentServer)
                    ) {
                        void analyzeRemoteTrackOpportunistic(currentServer, nextSong);
                    }
                }
            }
        },
        [privateMode, reportEvent],
    );

    const handleRepeat = useCallback(() => {
        const currentSong = activeSongRef.current ?? usePlayerStore.getState().getCurrentSong();
        reportEvent(currentSong, playedMsRef.current, true);
        playedMsRef.current = 0;
        lastSampleSecRef.current = null;
    }, [reportEvent]);

    usePlayerEvents(
        {
            onCurrentSongChange: handleSongChange,
            onPlayerProgress: handleProgress,
            onPlayerRepeated: handleRepeat,
        },
        [handleSongChange, handleProgress, handleRepeat],
    );
};

export const PlaybackEventTrackerHook = () => {
    usePlaybackEventTracker();
    return null;
};

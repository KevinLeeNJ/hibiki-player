import { useEffect, useRef } from 'react';

import { loadNativeMediaArtwork } from './native-media-artwork';
import { NativeMediaArtworkPublisher } from './native-media-artwork-publisher';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import {
    nativePlaybackTimeMs,
    subscribeNativePlaybackResync,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    useMediaSessionEnabled,
    usePlaybackType,
    usePlayerStore,
    useTimestampStoreBase,
} from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { MediaSessionAction, MediaSessionState } from '/@/shared/backend/media-session';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { QueueSong } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

const RETRY_INTERVAL_MS = 2000;

export function NativeMediaSessionHook() {
    const mediaSession = useMediaSessionEnabled();
    const type = usePlaybackType();
    const player = usePlayer();
    const playerRef = useRef(player);
    playerRef.current = player;

    useEffect(() => {
        if (
            !(getDesktopBridge()?.utils.isWindows() || getDesktopBridge()?.utils.isMacOS()) ||
            !mediaSession ||
            !isClientPlayback(type)
        )
            return;
        const { onAction, sync } = getDesktopBridge()!.hostBridge.mediaSession;
        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        let stopped = false;
        let active = false;
        let failed = false;
        let inFlight = false;
        let dirty = false;

        const runSync = async () => {
            if (stopped) return;
            inFlight = true;
            try {
                do {
                    dirty = false;
                    const song = usePlayerStore.getState().getCurrentSong();
                    const state = currentMediaState(song);
                    artwork.select(state?.id, song);
                    if (state || active) {
                        const cover = artwork.pending;
                        const actions = await sync(
                            state && cover ? { ...state, artwork: cover } : state,
                        );
                        if (cover) artwork.markDelivered(true);
                        active = state !== null;
                        failed = false;
                        if (!stopped && state?.id === currentTrackId()) {
                            for (const action of actions) {
                                applyMediaAction(playerRef.current, action, state?.id);
                            }
                        }
                    }
                } while (!stopped && dirty);
            } catch (error) {
                if (!stopped && !failed) {
                    logger.warn('Native transport controls unavailable', {
                        message: error instanceof Error ? error.message : String(error),
                    });
                }
                failed = true;
                artwork.markDelivered(false);
                if (!stopped && retryTimer === undefined) {
                    retryTimer = setTimeout(() => {
                        retryTimer = undefined;
                        scheduleSync();
                    }, RETRY_INTERVAL_MS);
                }
            } finally {
                inFlight = false;
            }
        };

        const scheduleSync = () => {
            if (stopped) return;
            if (retryTimer !== undefined) {
                clearTimeout(retryTimer);
                retryTimer = undefined;
            }
            if (inFlight) {
                dirty = true;
                return;
            }
            void runSync();
        };

        const artwork = new NativeMediaArtworkPublisher(
            loadNativeMediaArtwork,
            () => logger.debug('Native media artwork could not be prepared'),
            scheduleSync,
        );

        const unsubscribeAction = onAction?.((action) => {
            if (!stopped) {
                applyMediaAction(playerRef.current, action, currentTrackId());
            }
        });
        // The native session and audio commands share a host queue. Let transport
        // subscribers send first and merge the status and clock edges of one action.
        let scheduled = false;
        const syncAfterTransport = () => {
            if (scheduled || stopped) return;
            scheduled = true;
            queueMicrotask(() => {
                scheduled = false;
                scheduleSync();
            });
        };
        const unsubscribeTrack = usePlayerStore.subscribe((state) => {
            const song = state.getCurrentSong();
            return song ? songKey(song) : undefined;
        }, syncAfterTransport);
        const unsubscribeStatus = usePlayerStore.subscribe(
            (state) => state.player.status,
            syncAfterTransport,
        );
        const unsubscribeSpeed = usePlayerStore.subscribe(
            (state) => state.player.speed,
            syncAfterTransport,
        );
        const onSeek = syncAfterTransport;
        eventEmitter.on('PLAYER_SEEK_TO_TIMESTAMP', onSeek);
        const unsubscribeClockResync = subscribeNativePlaybackResync(syncAfterTransport);

        scheduleSync();
        return () => {
            stopped = true;
            if (retryTimer !== undefined) {
                clearTimeout(retryTimer);
            }
            unsubscribeAction?.();
            unsubscribeTrack();
            unsubscribeStatus();
            unsubscribeSpeed();
            eventEmitter.off('PLAYER_SEEK_TO_TIMESTAMP', onSeek);
            unsubscribeClockResync();
            artwork.dispose();
            void sync(null).catch((error: unknown) =>
                logger.warn('Native media session cleanup failed', { error }),
            );
        };
    }, [mediaSession, type]);

    return null;
}

function applyMediaAction(
    player: ReturnType<typeof usePlayer>,
    action: MediaSessionAction,
    trackId: string | undefined,
): void {
    switch (action.type) {
        case 'next':
            player.mediaNext(false);
            break;
        case 'pause':
            player.mediaPause();
            break;
        case 'play':
            player.mediaPlay();
            break;
        case 'previous':
            player.mediaPrevious(false);
            break;
        case 'seek':
            if (trackId === currentTrackId()) player.mediaSeekToTimestamp(action.position);
            break;
        case 'stop':
            player.mediaStop();
            break;
    }
}

function currentMediaState(song?: QueueSong): MediaSessionState | null {
    if (!song) return null;
    const { speed, status } = usePlayerStore.getState().player;
    const nativeMs = nativePlaybackTimeMs();
    const timestamp =
        nativeMs !== undefined ? nativeMs / 1000 : useTimestampStoreBase.getState().timestamp;
    return {
        album: (song.album ?? '').slice(0, 1024),
        artist: (song.artistName ?? '').slice(0, 1024),
        duration: Number.isFinite(song.duration) ? Math.max(0, song.duration / 1000) : 0,
        id: songKey(song),
        position: Number.isFinite(timestamp) ? Math.max(0, timestamp) : 0,
        rate: Number.isFinite(speed) ? Math.min(4, Math.max(0.25, speed)) : 1,
        status:
            status === PlayerStatus.PLAYING
                ? 'playing'
                : status === PlayerStatus.STOPPED
                  ? 'stopped'
                  : 'paused',
        title: song.name.slice(0, 1024),
    };
}

function currentTrackId(): string | undefined {
    const song = usePlayerStore.getState().getCurrentSong();
    return song ? songKey(song) : undefined;
}

function songKey(song: QueueSong): string {
    return `${song._serverId}/${song._uniqueId}`;
}

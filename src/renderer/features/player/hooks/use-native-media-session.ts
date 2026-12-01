import isElectron from 'is-electron';
import { useEffect, useRef } from 'react';

import { loadNativeMediaArtwork } from './native-media-artwork';
import { NativeMediaArtworkPublisher } from './native-media-artwork-publisher';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useIsRadioActive } from '/@/renderer/features/radio/hooks/use-radio-player';
import { usePlaybackSettings, usePlayerStore, useTimestampStoreBase } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { MediaSessionAction, MediaSessionState } from '/@/shared/backend/media-session';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { QueueSong } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

const POLL_INTERVAL_MS = 250;
const RETRY_INTERVAL_MS = 2000;

export function NativeMediaSessionHook() {
    const { mediaSession, type } = usePlaybackSettings();
    const radio = useIsRadioActive();
    const player = usePlayer();
    const playerRef = useRef(player);
    playerRef.current = player;

    useEffect(() => {
        if (
            !isElectron() ||
            !(window.api?.utils.isWindows() || window.api?.utils.isMacOS()) ||
            !mediaSession ||
            radio ||
            !isClientPlayback(type)
        )
            return;
        const { sync } = window.api.hostBridge.mediaSession;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stopped = false;
        let active = false;
        let failed = false;
        const artwork = new NativeMediaArtworkPublisher(loadNativeMediaArtwork, () =>
            logger.debug('Native media artwork could not be prepared'),
        );
        const poll = async () => {
            try {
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
                        for (const action of actions)
                            applyMediaAction(playerRef.current, action, state?.id);
                    }
                }
            } catch (error) {
                if (!stopped && !failed) {
                    logger.warn('Native transport controls unavailable', {
                        message: error instanceof Error ? error.message : String(error),
                    });
                }
                failed = true;
                artwork.markDelivered(false);
            }
            if (!stopped) {
                timer = setTimeout(
                    () => void poll(),
                    failed ? RETRY_INTERVAL_MS : POLL_INTERVAL_MS,
                );
            }
        };

        void poll();
        return () => {
            stopped = true;
            clearTimeout(timer);
            artwork.dispose();
            void sync(null).catch((error: unknown) =>
                logger.warn('Native media session cleanup failed', { error }),
            );
        };
    }, [mediaSession, radio, type]);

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
    const status = usePlayerStore.getState().player.status;
    const timestamp = useTimestampStoreBase.getState().timestamp;
    return {
        album: (song.album ?? '').slice(0, 1024),
        artist: (song.artistName ?? '').slice(0, 1024),
        duration: Number.isFinite(song.duration) ? Math.max(0, song.duration / 1000) : 0,
        id: songKey(song),
        position: Number.isFinite(timestamp) ? Math.max(0, timestamp) : 0,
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

import type { EventMap } from '/@/renderer/events/events';

import { useEffect } from 'react';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import {
    subscribeCurrentTrack,
    subscribeNextSongInsertion,
    subscribePlayerMute,
    subscribePlayerProgress,
    subscribePlayerQueue,
    subscribePlayerRepeat,
    subscribePlayerShuffle,
    subscribePlayerSpeed,
    subscribePlayerStatus,
    subscribePlayerVolume,
    subscribeQueueCleared,
} from '/@/renderer/store';

type EventHandler<E extends keyof EventMap> = (payload: EventMap[E]) => void;

interface PlayerEventsCallbacks {
    onCurrentSongChange?: Parameters<typeof subscribeCurrentTrack>[0];
    onMediaNext?: EventHandler<'MEDIA_NEXT'>;
    onMediaPrev?: EventHandler<'MEDIA_PREV'>;
    onNextSongInsertion?: Parameters<typeof subscribeNextSongInsertion>[0];
    onPlayerLyricsFetched?: EventHandler<'PLAYER_LYRICS_FETCHED'>;
    onPlayerMute?: Parameters<typeof subscribePlayerMute>[0];
    onPlayerPlay?: EventHandler<'PLAYER_PLAY'>;
    onPlayerProgress?: Parameters<typeof subscribePlayerProgress>[0];
    onPlayerQueueChange?: Parameters<typeof subscribePlayerQueue>[0];
    onPlayerRepeat?: Parameters<typeof subscribePlayerRepeat>[0];
    onPlayerRepeated?: EventHandler<'PLAYER_REPEATED'>;
    onPlayerSeekToTimestamp?: EventHandler<'PLAYER_SEEK_TO_TIMESTAMP'>;
    onPlayerShuffle?: Parameters<typeof subscribePlayerShuffle>[0];
    onPlayerSpeed?: Parameters<typeof subscribePlayerSpeed>[0];
    onPlayerStatus?: Parameters<typeof subscribePlayerStatus>[0];
    onPlayerStop?: EventHandler<'PLAYER_STOP'>;
    onPlayerVolume?: Parameters<typeof subscribePlayerVolume>[0];
    onQueueCleared?: Parameters<typeof subscribeQueueCleared>[0];
    onQueueRestored?: EventHandler<'QUEUE_RESTORED'>;
    onUserFavorite?: EventHandler<'USER_FAVORITE'>;
    onUserRating?: EventHandler<'USER_RATING'>;
}

export function usePlayerEvents(callbacks: PlayerEventsCallbacks, deps: React.DependencyList) {
    useEffect(() => {
        const unsubscribe: (() => void)[] = [];
        const listen = <E extends keyof EventMap>(event: E, callback?: EventHandler<E>) => {
            if (!callback) return;
            eventEmitter.on(event, callback);
            unsubscribe.push(() => eventEmitter.off(event, callback));
        };

        if (callbacks.onCurrentSongChange)
            unsubscribe.push(subscribeCurrentTrack(callbacks.onCurrentSongChange));
        if (callbacks.onNextSongInsertion)
            unsubscribe.push(subscribeNextSongInsertion(callbacks.onNextSongInsertion));
        if (callbacks.onPlayerProgress)
            unsubscribe.push(subscribePlayerProgress(callbacks.onPlayerProgress));
        if (callbacks.onPlayerQueueChange)
            unsubscribe.push(subscribePlayerQueue(callbacks.onPlayerQueueChange));
        if (callbacks.onQueueCleared)
            unsubscribe.push(subscribeQueueCleared(callbacks.onQueueCleared));
        if (callbacks.onPlayerStatus)
            unsubscribe.push(subscribePlayerStatus(callbacks.onPlayerStatus));
        if (callbacks.onPlayerVolume)
            unsubscribe.push(subscribePlayerVolume(callbacks.onPlayerVolume));
        if (callbacks.onPlayerMute) unsubscribe.push(subscribePlayerMute(callbacks.onPlayerMute));
        if (callbacks.onPlayerSpeed)
            unsubscribe.push(subscribePlayerSpeed(callbacks.onPlayerSpeed));
        if (callbacks.onPlayerRepeat)
            unsubscribe.push(subscribePlayerRepeat(callbacks.onPlayerRepeat));
        if (callbacks.onPlayerShuffle)
            unsubscribe.push(subscribePlayerShuffle(callbacks.onPlayerShuffle));

        listen('MEDIA_NEXT', callbacks.onMediaNext);
        listen('MEDIA_PREV', callbacks.onMediaPrev);
        listen('PLAYER_SEEK_TO_TIMESTAMP', callbacks.onPlayerSeekToTimestamp);
        listen('PLAYER_PLAY', callbacks.onPlayerPlay);
        listen('PLAYER_REPEATED', callbacks.onPlayerRepeated);
        listen('PLAYER_STOP', callbacks.onPlayerStop);
        listen('QUEUE_RESTORED', callbacks.onQueueRestored);
        listen('USER_FAVORITE', callbacks.onUserFavorite);
        listen('USER_RATING', callbacks.onUserRating);

        return () => unsubscribe.forEach((dispose) => dispose());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [...deps]);
}

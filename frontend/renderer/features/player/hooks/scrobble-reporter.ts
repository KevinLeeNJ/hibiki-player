import { useCallback } from 'react';

import { useSendScrobble } from '/@/renderer/features/player/mutations/scrobble-mutation';
import { usePlayerStore, useTimestampStoreBase } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { QueueSong, ScrobbleArgs, ScrobbleQuery, ServerType } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

type PlaybackEvent = NonNullable<ScrobbleQuery['event']>;

export function useScrobbleReporter(playbackRate: number) {
    const mutation = useSendScrobble();
    const report = useCallback(
        (
            song: QueueSong,
            event: PlaybackEvent,
            position: number,
            reason?: 'after submission' | 'from repeat' | 'seek',
        ) => {
            mutation.mutate(request(song, playbackRate, position, event), {
                onSuccess: () => {
                    const details =
                        reason && reason !== 'seek' ? { id: song.id, reason } : { id: song.id };
                    if (event === 'start' || event === 'stop') {
                        logger.info(`Scrobbled a ${event} event`, details);
                    } else if (reason || event === 'timeupdate') {
                        logger.debug('Scrobbled a timeupdate event', details);
                    } else {
                        logger.debug(
                            event === 'pause'
                                ? 'Scrobbled a pause event'
                                : 'Scrobbled an unpause event',
                            details,
                        );
                    }
                },
            });
        },
        [mutation, playbackRate],
    );

    const submit = useCallback(
        (song: QueueSong, reason: 'forced from UI' | 'from listened time') => {
            // Submissions use the track duration, while playback reports use the playhead.
            mutation.mutate(request(song, playbackRate, song.duration ?? 0), {
                onSuccess: () => {
                    logger.info('Scrobbled a submission event', { id: song.id, reason });
                    // Jellyfin treats submission as a stop. Resume its dashboard only for the same active entry.
                    const state = usePlayerStore.getState();
                    if (
                        song._serverType === ServerType.JELLYFIN &&
                        state.getCurrentSong()?._uniqueId === song._uniqueId &&
                        state.player.status === PlayerStatus.PLAYING
                    ) {
                        report(
                            song,
                            'unpause',
                            useTimestampStoreBase.getState().timestamp,
                            'after submission',
                        );
                    }
                },
            });
        },
        [mutation, playbackRate, report],
    );
    return { report, submit };
}

function request(
    song: QueueSong,
    playbackRate: number,
    position: number,
    event?: PlaybackEvent,
): ScrobbleArgs {
    return {
        apiClientProps: { serverId: song._serverId || '' },
        query: {
            albumId: song.albumId,
            ...(event ? { event } : {}),
            id: song.id,
            mediaType: song._itemType.includes('song') ? 'song' : 'podcast',
            playbackRate,
            position:
                song._serverType === ServerType.JELLYFIN
                    ? Math.round(position * 1e7)
                    : position * 1000,
            submission: !event,
        },
    };
}

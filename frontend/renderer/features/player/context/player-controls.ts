import type { usePlayerActions } from '/@/renderer/store';

import type { PlayerContext } from './player-context';

import { logger } from '/@/renderer/utils/logger';

type PlayerControls = Omit<
    PlayerContext,
    'addToQueueByData' | 'addToQueueByFetch' | 'addToQueueByListQuery' | 'clearQueue' | 'setQueue'
>;

const command = (message: string, execute: () => void) => () => {
    logger.debug(message);
    execute();
};

const parameter =
    <T>(message: string, key: string, execute: (value: T) => void) =>
    (value: T) => {
        logger.debug(message, { [key]: value });
        execute(value);
    };

export function createPlayerControls(actions: ReturnType<typeof usePlayerActions>): PlayerControls {
    return {
        clearSelected(items) {
            logger.debug('Cleared selected', { items: items.length });
            actions.clearSelected(items);
        },
        decreaseVolume: parameter('Decreased volume', 'amount', actions.decreaseVolume),
        getQueue: () => actions.getQueue().items,
        increaseVolume: parameter('Increased volume', 'amount', actions.increaseVolume),
        mediaNext(toNextAlbum) {
            logger.debug('Media next');
            actions.mediaNext(toNextAlbum);
        },
        mediaPause: command('Media pause', actions.mediaPause),
        mediaPlay: parameter('Media play', 'id', actions.mediaPlay),
        mediaPlayByIndex: parameter('Media play by index', 'index', actions.mediaPlayByIndex),
        mediaPrevious(toPreviousAlbum) {
            logger.debug('Media previous');
            actions.mediaPrevious(toPreviousAlbum);
        },
        mediaSeekToTimestamp: parameter(
            'Media seek to timestamp',
            'timestamp',
            actions.mediaSeekToTimestamp,
        ),
        mediaSkipBackward: command('Media skip backward', actions.mediaSkipBackward),
        mediaSkipForward: command('Media skip forward', actions.mediaSkipForward),
        mediaStop(options) {
            logger.debug('Media stop', { reset: options?.reset });
            actions.mediaStop(options);
        },
        mediaToggleMute: command('Media toggle mute', actions.mediaToggleMute),
        mediaTogglePlayPause: command('Media toggle play pause', actions.mediaTogglePlayPause),
        moveSelectedTo(items, edge, uniqueId, pinAboveUpNext) {
            logger.debug('Moved selected to', { edge, items, uniqueId });
            actions.moveSelectedTo(items, uniqueId, edge, pinAboveUpNext);
        },
        moveSelectedToBottom: parameter(
            'Moved selected to bottom',
            'items',
            actions.moveSelectedToBottom,
        ),
        moveSelectedToNext: parameter(
            'Moved selected to next',
            'items',
            actions.moveSelectedToNext,
        ),
        moveSelectedToTop: parameter('Moved selected to top', 'items', actions.moveSelectedToTop),
        setRepeat: parameter('Set repeat', 'repeat', actions.setRepeat),
        setShuffle: parameter('Set shuffle', 'shuffle', actions.setShuffle),
        setSpeed: parameter('Set speed', 'speed', actions.setSpeed),
        setVolume: parameter('Set volume', 'volume', actions.setVolume),
        shuffle: command('Shuffle', actions.shuffle),
        shuffleAll: command('Shuffle all', actions.shuffleAll),
        shuffleSelected: parameter('Shuffle selected', 'items', actions.shuffleSelected),
        toggleRepeat: command('Toggle repeat', actions.toggleRepeat),
        toggleShuffle: command('Toggle shuffle', actions.toggleShuffle),
    };
}

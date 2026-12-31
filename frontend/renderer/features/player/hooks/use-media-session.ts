import debounce from 'lodash/debounce';
import { useEffect, useMemo, useRef } from 'react';

import { getItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    useMediaSessionEnabled,
    usePlaybackType,
    usePlayerStore,
    useSkipButtons,
    useTimestampStoreBase,
} from '/@/renderer/store';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

export function MediaSessionHook() {
    const mediaSessionEnabled = useMediaSessionEnabled();
    const playbackType = usePlaybackType();
    const platform = getDesktopBridge()?.utils;
    const enabled = Boolean(
        navigator.mediaSession &&
        mediaSessionEnabled &&
        playbackType === PlayerType.LOCAL &&
        !platform?.isWindows() &&
        !platform?.isMacOS(),
    );
    useActionHandlers(enabled);

    // Coalesce rapid skips so the browser doesn't tear down the media session.
    const update = useMemo(() => debounce(updateMetadata, 100), []);
    useEffect(() => () => update.cancel(), [enabled, update]);
    usePlayerEvents(
        enabled
            ? {
                  onCurrentSongChange: ({ song }) => update(song),
                  onPlayerRepeated: () => update(usePlayerStore.getState().getCurrentSong()),
                  onPlayerStatus: ({ status }) => {
                      navigator.mediaSession.playbackState =
                          status === PlayerStatus.PLAYING ? 'playing' : 'paused';
                  },
              }
            : {},
        [enabled, update],
    );
    return null;
}

function updateMetadata(song: QueueSong | undefined) {
    if (!song || typeof MediaMetadata !== 'function') return;
    const imageUrl = getItemImageUrl({
        id: song.imageId || undefined,
        imageUrl: song.imageUrl,
        itemType: LibraryItem.SONG,
        preferLocalCache: false,
        type: 'itemCard',
    });
    navigator.mediaSession.metadata = new MediaMetadata({
        album: song.album ?? '',
        artist: song.artistName ?? '',
        artwork: imageUrl ? [{ src: imageUrl, type: 'image/png' }] : [],
        title: song.name ?? '',
    });
}

function useActionHandlers(enabled: boolean) {
    const player = usePlayer();
    const skip = useSkipButtons();
    const latest = useRef({ player, skip });
    useEffect(() => {
        latest.current = { player, skip };
    }, [player, skip]);

    useEffect(() => {
        const seekBy = (seconds: number) => {
            latest.current.player.mediaSeekToTimestamp(
                useTimestampStoreBase.getState().timestamp + seconds,
            );
        };
        const handlers = {
            nexttrack: () => latest.current.player.mediaNext(false),
            pause: () => latest.current.player.mediaPause(),
            play: () => latest.current.player.mediaPlay(),
            previoustrack: () => latest.current.player.mediaPrevious(false),
            seekbackward: ({ seekOffset }) =>
                seekBy(-(seekOffset || latest.current.skip?.skipBackwardSeconds || 5)),
            seekforward: ({ seekOffset }) =>
                seekBy(seekOffset || latest.current.skip?.skipForwardSeconds || 5),
            seekto: ({ seekOffset, seekTime }) => {
                if (seekTime !== undefined) latest.current.player.mediaSeekToTimestamp(seekTime);
                else if (seekOffset) seekBy(seekOffset);
            },
            stop: () => latest.current.player.mediaStop(),
        } satisfies Partial<Record<MediaSessionAction, MediaSessionActionHandler>>;
        const register = (active: boolean) => {
            for (const [action, handler] of Object.entries(handlers)) {
                navigator.mediaSession?.setActionHandler(
                    action as MediaSessionAction,
                    active ? handler : null,
                );
            }
        };
        register(enabled);
        return enabled ? () => register(false) : undefined;
    }, [enabled]);
}

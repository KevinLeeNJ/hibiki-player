import React, { useEffect } from 'react';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { lyricsMetadataToLrc } from '/@/renderer/features/lyrics/components/lyrics-export-form';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { usePlayerActions, usePlayerSong } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerShuffle } from '/@/shared/types/types';

const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;
function getMpris() {
    const bridge = isDesktop() ? getDesktopBridge() : null;
    return bridge?.utils?.isLinux() || bridge?.utils?.isMacOS() ? (bridge.mpris ?? null) : null;
}
const mpris = getMpris();

export const useMPRIS = () => {
    const { mediaSeekToTimestamp, mediaSkipForward, setVolume, toggleRepeat, toggleShuffle } =
        usePlayerActions();
    const currentSong = usePlayerSong();

    const imageUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageUrl,
        itemType: LibraryItem.SONG,
        type: 'itemCard',
    });

    useEffect(() => {
        if (!mpris) {
            return;
        }

        mpris.requestPosition(({ position }) => mediaSeekToTimestamp(position));
        mpris.requestSeek(({ offset }) => mediaSkipForward(offset));
        mpris.requestToggleRepeat(() => toggleRepeat());
        mpris.requestToggleShuffle(() => toggleShuffle());
        mpris.requestVolume(({ volume }) => setVolume(volume));

        return () => {
            ipc?.removeAllListeners('mpris-request-toggle-repeat');
            ipc?.removeAllListeners('mpris-request-toggle-shuffle');
            ipc?.removeAllListeners('request-position');
            ipc?.removeAllListeners('request-seek');
            ipc?.removeAllListeners('request-volume');
        };
    }, [mediaSeekToTimestamp, mediaSkipForward, setVolume, toggleRepeat, toggleShuffle]);

    useEffect(() => {
        mpris?.updateSong(currentSong, imageUrl);
    }, [currentSong, imageUrl]);

    usePlayerEvents(
        {
            onPlayerLyricsFetched: ({ lyrics, offsetMs, synced }) =>
                mpris?.updateLyrics(lyricsMetadataToLrc(lyrics, offsetMs ?? 0, synced)),
            onPlayerProgress: ({ timestamp }) => mpris?.updatePosition(timestamp),
            onPlayerRepeat: ({ repeat }) => mpris?.updateRepeat(repeat),
            onPlayerSeekToTimestamp: ({ timestamp }) => mpris?.updateSeek(timestamp),
            onPlayerShuffle: ({ shuffle }) => mpris?.updateShuffle(shuffle !== PlayerShuffle.NONE),
            onPlayerStatus: ({ status }) => mpris?.updateStatus(status),
            onPlayerVolume: ({ volume }) => mpris?.updateVolume(volume),
        },
        [],
    );
};

const MPRISHookInner = () => {
    useMPRIS();
    return null;
};

export const MPRISHook = () => (getMpris() ? React.createElement(MPRISHookInner) : null);

import React, { useEffect } from 'react';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { lyricsMetadataToLrc } from '/@/renderer/features/lyrics/components/lyrics-export-form';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { usePlayerActions, usePlayerSong } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerShuffle } from '/@/shared/types/types';

const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;
const utils = isDesktop() ? (getDesktopBridge()?.utils ?? null) : null;
const mpris =
    isDesktop() && (utils?.isLinux() || utils?.isMacOS())
        ? (getDesktopBridge()?.mpris ?? null)
        : null;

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

        mpris?.requestPosition((data: { position: number }) => {
            mediaSeekToTimestamp(data.position);
        });

        mpris?.requestSeek((data: { offset: number }) => {
            mediaSkipForward(data.offset);
        });

        mpris?.requestToggleRepeat(() => {
            toggleRepeat();
        });

        mpris?.requestToggleShuffle(() => {
            toggleShuffle();
        });

        mpris?.requestVolume((data: { volume: number }) => {
            setVolume(data.volume);
        });

        return () => {
            ipc?.removeAllListeners('mpris-request-toggle-repeat');
            ipc?.removeAllListeners('mpris-request-toggle-shuffle');
            ipc?.removeAllListeners('request-position');
            ipc?.removeAllListeners('request-seek');
            ipc?.removeAllListeners('request-volume');
        };
    }, [mediaSeekToTimestamp, mediaSkipForward, setVolume, toggleRepeat, toggleShuffle]);

    // Update MPRIS when song or imageUrl changes
    useEffect(() => {
        if (!mpris) {
            return;
        }

        mpris?.updateSong(currentSong, imageUrl);
    }, [currentSong, imageUrl]);

    usePlayerEvents(
        {
            onCurrentSongChange: () => {
                // The effect above will handle the update when currentSong changes
            },
            onPlayerLyricsFetched: (properties) => {
                if (!mpris) {
                    return;
                }

                const formattedLyrics = lyricsMetadataToLrc(
                    properties.lyrics,
                    properties.offsetMs ?? 0,
                    properties.synced,
                );

                mpris?.updateLyrics(formattedLyrics);
            },
            onPlayerProgress: (properties) => {
                if (!mpris) {
                    return;
                }

                const timestamp = properties.timestamp;
                mpris?.updatePosition(timestamp);
            },
            onPlayerRepeat: (properties) => {
                if (!mpris) {
                    return;
                }

                mpris?.updateRepeat(properties.repeat);
            },
            onPlayerSeekToTimestamp: (properties) => {
                if (!mpris) {
                    return;
                }

                const timestamp = properties.timestamp;
                mpris?.updateSeek(timestamp);
            },
            onPlayerShuffle: (properties) => {
                if (!mpris) {
                    return;
                }

                const isShuffleEnabled = properties.shuffle !== PlayerShuffle.NONE;
                mpris?.updateShuffle(isShuffleEnabled);
            },
            onPlayerStatus: (properties) => {
                if (!mpris) {
                    return;
                }

                mpris?.updateStatus(properties.status);
            },
            onPlayerVolume: (properties) => {
                if (!mpris) {
                    return;
                }

                mpris?.updateVolume(properties.volume);
            },
        },
        [],
    );
};

const MPRISHookInner = () => {
    useMPRIS();
    return null;
};

export const MPRISHook = () => {
    const isElectronEnv = isDesktop();
    const utils = isElectronEnv ? (getDesktopBridge()?.utils ?? null) : null;
    const mpris =
        isElectronEnv && (utils?.isLinux() || utils?.isMacOS())
            ? (getDesktopBridge()?.mpris ?? null)
            : null;

    if (mpris === null) {
        return null;
    }

    return React.createElement(MPRISHookInner);
};

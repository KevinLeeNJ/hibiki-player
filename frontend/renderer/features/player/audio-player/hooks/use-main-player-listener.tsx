import { t } from 'i18next';
import { useCallback, useEffect } from 'react';

import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { usePlayerActions, useVolumeWheelStep } from '/@/renderer/store';
import { toast } from '/@/shared/components/toast/toast';

const playerListener = isDesktop() ? (getDesktopBridge()?.playerListener ?? null) : null;
const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;

export const useMainPlayerListener = () => {
    const volumeWheelStep = useVolumeWheelStep();
    const {
        decreaseVolume,
        increaseVolume,
        mediaAutoNext,
        mediaNext,
        mediaPause,
        mediaPlay,
        mediaPrevious,
        mediaSkipBackward,
        mediaSkipForward,
        mediaStop,
        mediaToggleMute,
        mediaTogglePlayPause,
        toggleRepeat,
        toggleShuffle,
    } = usePlayerActions();

    const handlePlayerError = useCallback(
        (message: string) => {
            toast.error({
                id: 'player-error',
                message,
                title: t('error.playbackError') as string,
            });
            mediaPause();
        },
        [mediaPause],
    );

    useEffect(() => {
        if (!playerListener) {
            return;
        }

        playerListener.rendererPlayPause(() => {
            mediaTogglePlayPause();
        });

        playerListener.rendererNext(() => {
            mediaNext(false);
        });

        playerListener.rendererNextAlbum(() => {
            mediaNext(true);
        });

        playerListener.rendererPrevious(() => {
            mediaPrevious(false);
        });

        playerListener.rendererPreviousAlbum(() => {
            mediaPrevious(true);
        });

        playerListener.rendererPlay(() => {
            mediaPlay();
        });

        playerListener.rendererPause(() => {
            mediaPause();
        });

        playerListener.rendererStop(() => {
            mediaStop({ reset: false });
        });

        playerListener.rendererSkipForward(() => {
            mediaSkipForward();
        });

        playerListener.rendererSkipBackward(() => {
            mediaSkipBackward();
        });

        playerListener.rendererToggleShuffle(() => {
            toggleShuffle();
        });

        playerListener.rendererToggleRepeat(() => {
            toggleRepeat();
        });

        playerListener.rendererVolumeMute(() => {
            mediaToggleMute();
        });

        playerListener.rendererVolumeUp(() => {
            increaseVolume(volumeWheelStep);
        });

        playerListener.rendererVolumeDown(() => {
            decreaseVolume(volumeWheelStep);
        });

        playerListener.rendererError((message: string) => {
            handlePlayerError(message);
        });

        return () => {
            ipc?.removeAllListeners('renderer-player-play-pause');
            ipc?.removeAllListeners('renderer-player-next');
            ipc?.removeAllListeners('renderer-player-next-album');
            ipc?.removeAllListeners('renderer-player-previous');
            ipc?.removeAllListeners('renderer-player-previous-album');
            ipc?.removeAllListeners('renderer-player-play');
            ipc?.removeAllListeners('renderer-player-pause');
            ipc?.removeAllListeners('renderer-player-stop');
            ipc?.removeAllListeners('renderer-player-skip-forward');
            ipc?.removeAllListeners('renderer-player-skip-backward');
            ipc?.removeAllListeners('renderer-player-toggle-shuffle');
            ipc?.removeAllListeners('renderer-player-toggle-repeat');
            ipc?.removeAllListeners('renderer-player-volume-mute');
            ipc?.removeAllListeners('renderer-player-volume-up');
            ipc?.removeAllListeners('renderer-player-volume-down');
            ipc?.removeAllListeners('renderer-player-error');
        };
    }, [
        decreaseVolume,
        handlePlayerError,
        increaseVolume,
        mediaAutoNext,
        mediaNext,
        mediaPause,
        mediaPlay,
        mediaPrevious,
        mediaSkipForward,
        mediaSkipBackward,
        mediaStop,
        mediaToggleMute,
        mediaTogglePlayPause,
        toggleRepeat,
        toggleShuffle,
        volumeWheelStep,
    ]);
};

const MainPlayerListenerHookInner = () => {
    useMainPlayerListener();
    return null;
};

export const MainPlayerListenerHook = () => {
    const isDesktopEnv = isDesktop();
    const activePlayerListener = isDesktopEnv ? (getDesktopBridge()?.playerListener ?? null) : null;

    if (activePlayerListener === null) {
        return null;
    }

    return <MainPlayerListenerHookInner />;
};

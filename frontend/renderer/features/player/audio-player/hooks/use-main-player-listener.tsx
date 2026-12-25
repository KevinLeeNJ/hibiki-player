import { t } from 'i18next';
import { useEffect } from 'react';

import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { usePlayerActions, useVolumeWheelStep } from '/@/renderer/store';
import { toast } from '/@/shared/components/toast/toast';

const playerListener = isDesktop() ? (getDesktopBridge()?.playerListener ?? null) : null;
const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;

export const useMainPlayerListener = () => {
    const volumeWheelStep = useVolumeWheelStep();
    const actions = usePlayerActions();

    useEffect(() => {
        if (!playerListener) {
            return;
        }

        playerListener.rendererPlayPause(() => actions.mediaTogglePlayPause());
        playerListener.rendererNext(() => actions.mediaNext(false));
        playerListener.rendererNextAlbum(() => actions.mediaNext(true));
        playerListener.rendererPrevious(() => actions.mediaPrevious(false));
        playerListener.rendererPreviousAlbum(() => actions.mediaPrevious(true));
        playerListener.rendererPlay(() => actions.mediaPlay());
        playerListener.rendererPause(() => actions.mediaPause());
        playerListener.rendererStop(() => actions.mediaStop({ reset: false }));
        playerListener.rendererSkipForward(() => actions.mediaSkipForward());
        playerListener.rendererSkipBackward(() => actions.mediaSkipBackward());
        playerListener.rendererToggleShuffle(() => actions.toggleShuffle());
        playerListener.rendererToggleRepeat(() => actions.toggleRepeat());
        playerListener.rendererVolumeMute(() => actions.mediaToggleMute());
        playerListener.rendererVolumeUp(() => actions.increaseVolume(volumeWheelStep));
        playerListener.rendererVolumeDown(() => actions.decreaseVolume(volumeWheelStep));
        playerListener.rendererError((message: string) => {
            toast.error({
                id: 'player-error',
                message,
                title: t('error.playbackError') as string,
            });
            actions.mediaPause();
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
    }, [actions, volumeWheelStep]);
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

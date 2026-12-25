import { useEffect } from 'react';

import { useIsLocalVisualizerSurfaceVisible } from '/@/renderer/features/player/hooks/use-is-local-visualizer-surface-visible';
import {
    useVisualizerExclusiveBlocked,
    useVisualizerNativeCapture,
} from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import { NativeVisualizerBridge } from '/@/renderer/features/visualizer/components/native-visualizer-bridge';
import { setNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useFullScreenPlayerStore, usePlaybackType } from '/@/renderer/store';
import { isClientPlayback } from '/@/shared/backend/playback-target';

export function VisualizerSystemAudioBridgeHook() {
    const playbackType = usePlaybackType();
    const useNativeCapture = useVisualizerNativeCapture();
    const blocked = useVisualizerExclusiveBlocked();
    const isVisualizerSurfaceVisible = useIsLocalVisualizerSurfaceVisible();

    useEffect(() => {
        if (!isDesktop()) {
            return;
        }

        const shouldReportVisible =
            isClientPlayback(playbackType) && isVisualizerSurfaceVisible && !useNativeCapture;

        getDesktopBridge()?.visualizer?.setLocalSurfaceVisible(shouldReportVisible);

        return () => {
            getDesktopBridge()?.visualizer?.setLocalSurfaceVisible(false);
        };
    }, [useNativeCapture, playbackType, isVisualizerSurfaceVisible]);

    useEffect(() => {
        if (!isDesktop() || !blocked) return;
        const fullScreen = useFullScreenPlayerStore.getState();
        if (fullScreen.visualizerExpanded) {
            fullScreen.actions.setStore({
                expanded: fullScreen.visualizerReturnToPlayer,
                visualizerExpanded: false,
                visualizerReturnToPlayer: false,
            });
        }
    }, [blocked]);

    useEffect(() => {
        if (!isDesktop() || useNativeCapture) return;
        setNativeVisualizerFailed(false);
    }, [useNativeCapture]);

    if (!isDesktop() || !isClientPlayback(playbackType)) {
        return null;
    }

    if (!useNativeCapture || blocked || !isVisualizerSurfaceVisible) {
        return null;
    }

    return <NativeVisualizerBridge />;
}

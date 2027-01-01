import { isExclusiveOutputActive } from '/@/renderer/features/player/audio-player/native-output-support';
import {
    supportsSilentAudioContext,
    supportsWebAudioContext,
} from '/@/renderer/features/visualizer/native-visualizer-input';
import { useNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { getDesktopBridge, getDesktopHost } from '/@/renderer/platform/runtime';
import { usePlaybackType, useSettingsStore } from '/@/renderer/store';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { PlayerType } from '/@/shared/types/types';

export type VisualizerBlockReason = 'dlna' | 'exclusive' | null;

export function useVisualizerBlockReason(): VisualizerBlockReason {
    const playbackType = usePlaybackType();
    const exclusive = useVisualizerExclusiveMode();
    const failed = useNativeVisualizerFailed();
    if (playbackType === PlayerType.DLNA) return 'dlna';
    if (!usesNativeCapture(playbackType, exclusive)) return null;
    if (failed) return 'exclusive';
    if (supportsSilentAudioContext()) return null;
    return exclusive || !supportsWebAudioContext() ? 'exclusive' : null;
}

export function useVisualizerExclusiveBlocked(): boolean {
    return useVisualizerBlockReason() !== null;
}

export function useVisualizerExclusiveMode(): boolean {
    return useSettingsStore(({ playback }) => isExclusiveOutputActive(playback));
}

export function useVisualizerNativeCapture(): boolean {
    return usesNativeCapture(usePlaybackType(), useVisualizerExclusiveMode());
}

function usesNativeCapture(playbackType: PlayerType, exclusive: boolean): boolean {
    return (
        isClientPlayback(playbackType) &&
        (exclusive ||
            getDesktopHost() === 'tauri' ||
            Boolean(getDesktopBridge()?.utils?.isMacOS?.()))
    );
}

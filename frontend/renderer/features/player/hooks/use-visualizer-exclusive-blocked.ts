import { isExclusiveOutputAvailableForDevice } from '/@/renderer/features/player/audio-player/native-output-support';
import {
    supportsSilentAudioContext,
    supportsWebAudioContext,
} from '/@/renderer/features/visualizer/native-visualizer-input';
import { useNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { getDesktopBridge, getDesktopHost } from '/@/renderer/platform/runtime';
import { usePlaybackSettings, usePlaybackType } from '/@/renderer/store';
import { isClientPlayback } from '/@/shared/backend/playback-target';
import { PlayerType } from '/@/shared/types/types';

export type VisualizerBlockReason = 'dlna' | 'exclusive' | null;

export function useVisualizerBlockReason(): VisualizerBlockReason {
    const playbackType = usePlaybackType();
    const nativeCapture = useVisualizerNativeCapture();
    const exclusive = useVisualizerExclusiveMode();
    const failed = useNativeVisualizerFailed();
    if (playbackType === PlayerType.DLNA) return 'dlna';
    if (!nativeCapture) return null;
    if (failed) return 'exclusive';
    if (supportsSilentAudioContext()) return null;
    return exclusive || !supportsWebAudioContext() ? 'exclusive' : null;
}

export function useVisualizerExclusiveBlocked(): boolean {
    return useVisualizerBlockReason() !== null;
}

export function useVisualizerExclusiveMode(): boolean {
    const { mpvProperties, nativeAudioDeviceId } = usePlaybackSettings();
    const playbackType = usePlaybackType();
    return (
        isExclusiveOutputAvailableForDevice(nativeAudioDeviceId) &&
        isClientPlayback(playbackType) &&
        mpvProperties.audioExclusiveMode === 'yes'
    );
}

export function useVisualizerNativeCapture(): boolean {
    const exclusive = useVisualizerExclusiveMode();
    const playbackType = usePlaybackType();
    return (
        isClientPlayback(playbackType) &&
        (exclusive ||
            getDesktopHost() === 'tauri' ||
            Boolean(getDesktopBridge()?.utils?.isMacOS?.()))
    );
}

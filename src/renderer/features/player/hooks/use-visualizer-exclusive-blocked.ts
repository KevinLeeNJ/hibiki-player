import isElectron from 'is-electron';

import { isExclusiveOutputAvailableForDevice } from '/@/renderer/features/player/audio-player/native-output-support';
import { supportsSilentAudioContext } from '/@/renderer/features/visualizer/native-visualizer-input';
import { useNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { usePlaybackSettings, usePlaybackType } from '/@/renderer/store';
import { isClientPlayback } from '/@/shared/backend/playback-target';

export function useVisualizerExclusiveBlocked(): boolean {
    const nativeCapture = useVisualizerNativeCapture();
    const failed = useNativeVisualizerFailed();
    return nativeCapture && (failed || !supportsSilentAudioContext());
}

export function useVisualizerExclusiveMode(): boolean {
    const { mpvProperties, nativeAudioDeviceId } = usePlaybackSettings();
    const playbackType = usePlaybackType();
    return (
        isElectron() &&
        isExclusiveOutputAvailableForDevice(nativeAudioDeviceId) &&
        isClientPlayback(playbackType) &&
        mpvProperties.audioExclusiveMode === 'yes'
    );
}

export function useVisualizerNativeCapture(): boolean {
    const exclusive = useVisualizerExclusiveMode();
    const playbackType = usePlaybackType();
    return (
        isElectron() &&
        isClientPlayback(playbackType) &&
        (exclusive || Boolean(window.api?.utils?.isMacOS?.()))
    );
}

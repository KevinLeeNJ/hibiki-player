import isElectron from 'is-electron';

import { isExclusiveOutputSupported } from '/@/renderer/features/player/audio-player/native-output-support';
import { supportsSilentAudioContext } from '/@/renderer/features/visualizer/native-visualizer-input';
import { useNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { useMpvSettings, usePlaybackType } from '/@/renderer/store';
import { isClientPlayback } from '/@/shared/backend/playback-target';

export function useVisualizerExclusiveBlocked(): boolean {
    const nativeCapture = useVisualizerNativeCapture();
    const failed = useNativeVisualizerFailed();
    return nativeCapture && (failed || !supportsSilentAudioContext());
}

export function useVisualizerExclusiveMode(): boolean {
    const { audioExclusiveMode } = useMpvSettings();
    const playbackType = usePlaybackType();
    return (
        isElectron() &&
        isExclusiveOutputSupported() &&
        isClientPlayback(playbackType) &&
        audioExclusiveMode === 'yes'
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

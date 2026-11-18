import isElectron from 'is-electron';

import { useSettingsStore } from '/@/renderer/store';

export function useVisualizerAudioEnabled(): boolean {
    const webAudio = useSettingsStore((state) => state.playback.webAudio);
    return isElectron() || webAudio;
}

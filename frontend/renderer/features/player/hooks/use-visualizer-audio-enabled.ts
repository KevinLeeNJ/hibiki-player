import { isDesktop } from '/@/renderer/platform/runtime';
import { useSettingsStore } from '/@/renderer/store';

export function useVisualizerAudioEnabled(): boolean {
    const webAudio = useSettingsStore((state) => state.playback.webAudio);
    return isDesktop() || webAudio;
}

import { useMemo } from 'react';
import { useLocation } from 'react-router';

import { useVisualizerAudioEnabled } from '/@/renderer/features/player/hooks/use-visualizer-audio-enabled';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCombinedLyricsAndVisualizer,
    useShowLyricsInSidebar,
    useShowQueueInSidebar,
    useShowVisualizerInSidebar,
    useSidebarPanelOrder,
} from '/@/renderer/store';

export type SidebarPanelType = 'lyrics' | 'queue' | 'visualizer';

export function useSidebarPanels(): SidebarPanelType[] {
    const location = useLocation();
    const combinedLyricsAndVisualizer = useCombinedLyricsAndVisualizer();
    const showLyricsInSidebar = useShowLyricsInSidebar();
    const showQueueInSidebar = useShowQueueInSidebar();
    const showVisualizerInSidebar = useShowVisualizerInSidebar();
    const sidebarPanelOrder = useSidebarPanelOrder();
    const visualizerAudioEnabled = useVisualizerAudioEnabled();

    return useMemo(() => {
        const showVisualizer = showVisualizerInSidebar && visualizerAudioEnabled;
        const showQueue = showQueueInSidebar && location.pathname !== AppRoute.NOW_PLAYING;

        if (combinedLyricsAndVisualizer) {
            return sidebarPanelOrder.filter((panel): panel is SidebarPanelType => {
                if (panel === 'queue') return showQueue;
                if (panel === 'lyrics') return showLyricsInSidebar || showVisualizer;
                return false;
            });
        }

        return sidebarPanelOrder.filter((panel): panel is SidebarPanelType => {
            if (panel === 'queue') return showQueue;
            if (panel === 'lyrics') return showLyricsInSidebar;
            if (panel === 'visualizer') return showVisualizer;
            return false;
        });
    }, [
        combinedLyricsAndVisualizer,
        location.pathname,
        showLyricsInSidebar,
        showQueueInSidebar,
        showVisualizerInSidebar,
        sidebarPanelOrder,
        visualizerAudioEnabled,
    ]);
}

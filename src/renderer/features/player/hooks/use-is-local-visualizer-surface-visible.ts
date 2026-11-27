import { useVisualizerAudioEnabled } from './use-visualizer-audio-enabled';

import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import {
    useAppStore,
    useFullScreenPlayerStore,
    useShowVisualizerInSidebar,
    useSideQueueType,
} from '/@/renderer/store';

export function useIsLocalVisualizerSurfaceVisible(): boolean {
    const audioEnabled = useVisualizerAudioEnabled();
    const isMobile = useIsMobile();
    const rightExpanded = useAppStore((state) => state.sidebar.rightExpanded);
    const showVisualizerInSidebar = useShowVisualizerInSidebar();
    const sideQueueType = useSideQueueType();
    const { activeTab, expanded, visualizerExpanded } = useFullScreenPlayerStore();
    const sidebarVisible =
        !isMobile && rightExpanded && sideQueueType === 'sideQueue' && showVisualizerInSidebar;

    return (
        audioEnabled &&
        (visualizerExpanded || (expanded ? activeTab === 'visualizer' : sidebarVisible))
    );
}

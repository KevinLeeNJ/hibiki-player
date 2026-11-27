import { useShallow } from 'zustand/react/shallow';

import { useVisualizerAudioEnabled } from './use-visualizer-audio-enabled';

import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import {
    useAppStore,
    useFullScreenPlayerStore,
    useShowVisualizerInSidebar,
    useSideQueueType,
} from '/@/renderer/store';

export function useIsLocalVisualizerSurfaceVisible(): boolean {
    const isDocumentVisible = useDocumentVisible();
    const audioEnabled = useVisualizerAudioEnabled();
    const isMobile = useIsMobile();
    const rightExpanded = useAppStore((state) => state.sidebar.rightExpanded);
    const showVisualizerInSidebar = useShowVisualizerInSidebar();
    const sideQueueType = useSideQueueType();
    const { activeTab, expanded, visualizerExpanded } = useFullScreenPlayerStore(
        useShallow((state) => ({
            activeTab: state.activeTab,
            expanded: state.expanded,
            visualizerExpanded: state.visualizerExpanded,
        })),
    );
    const sidebarVisible =
        !isMobile && rightExpanded && sideQueueType === 'sideQueue' && showVisualizerInSidebar;

    return (
        isDocumentVisible &&
        audioEnabled &&
        (visualizerExpanded || (expanded ? activeTab === 'visualizer' : sidebarVisible))
    );
}

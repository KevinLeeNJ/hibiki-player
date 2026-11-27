import { AnimatePresence } from 'motion/react';
import { lazy, Suspense } from 'react';

import { useFullScreenPlayerStore } from '/@/renderer/store/full-screen-player.store';

const FullScreenVisualizer = lazy(() =>
    import('/@/renderer/features/player/components/full-screen-visualizer').then((module) => ({
        default: module.FullScreenVisualizer,
    })),
);

export const FullScreenVisualizerOverlay = () => {
    const isFullScreenVisualizerExpanded = useFullScreenPlayerStore(
        (state) => state.visualizerExpanded,
    );

    return (
        <AnimatePresence initial={false}>
            {isFullScreenVisualizerExpanded && (
                <Suspense fallback={null}>
                    <FullScreenVisualizer />
                </Suspense>
            )}
        </AnimatePresence>
    );
};

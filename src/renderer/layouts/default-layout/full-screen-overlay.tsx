import { AnimatePresence } from 'motion/react';
import { lazy, Suspense } from 'react';

import { useFullScreenPlayerStore } from '/@/renderer/store';

let fullScreenPlayerPromise: null | Promise<{
    default: typeof import('/@/renderer/features/player/components/full-screen-player').FullScreenPlayer;
}> = null;

export const preloadFullScreenPlayer = () => {
    if (!fullScreenPlayerPromise) {
        fullScreenPlayerPromise =
            import('/@/renderer/features/player/components/full-screen-player').then((module) => ({
                default: module.FullScreenPlayer,
            }));
    }

    return fullScreenPlayerPromise;
};

const FullScreenPlayer = lazy(preloadFullScreenPlayer);

export const FullScreenOverlay = () => {
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);

    return (
        <AnimatePresence initial={false}>
            {isFullScreenPlayerExpanded && (
                <Suspense fallback={null}>
                    <FullScreenPlayer />
                </Suspense>
            )}
        </AnimatePresence>
    );
};

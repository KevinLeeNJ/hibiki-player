import { lazy, Suspense, useEffect, useState } from 'react';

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
    const [hasOpened, setHasOpened] = useState(isFullScreenPlayerExpanded);

    useEffect(() => {
        if (isFullScreenPlayerExpanded && !hasOpened) {
            setHasOpened(true);
        }
    }, [hasOpened, isFullScreenPlayerExpanded]);

    if (!hasOpened) {
        return null;
    }

    return (
        <Suspense fallback={null}>
            <FullScreenPlayer expanded={isFullScreenPlayerExpanded} />
        </Suspense>
    );
};

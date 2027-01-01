import { useModals } from '@mantine/modals';
import clsx from 'clsx';
import { motion, Variants } from 'motion/react';
import { lazy, memo, ReactNode, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import styles from './full-screen-visualizer.module.css';

import { FullScreenVisualizerSongInfo } from '/@/renderer/features/player/components/full-screen-visualizer-song-info';
import { useVisualizerAudioEnabled } from '/@/renderer/features/player/hooks/use-visualizer-audio-enabled';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
} from '/@/renderer/store/full-screen-player.store';
import { useWindowSettings } from '/@/renderer/store/settings.store';
import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';
import { Platform } from '/@/shared/types/types';

const AudioMotionAnalyzerVisualizer = lazy(() =>
    import('../../visualizer/components/audiomotionanalyzer/visualizer').then((module) => ({
        default: module.Visualizer,
    })),
);

const containerVariants: Variants = {
    closed: {
        opacity: 0,
        transition: { duration: 0.25, ease: LIQUID_EASE },
    },
    open: {
        opacity: 1,
        transition: { duration: 0.3, ease: LIQUID_EASE },
    },
};

const VisualizerContainer = memo(
    ({
        children,
        isMobile,
        windowBarStyle,
    }: {
        children: ReactNode;
        isMobile: boolean;
        windowBarStyle: Platform;
    }) => {
        return (
            <motion.div
                animate="open"
                className={clsx(styles.container, 'full-screen-visualizer-container', {
                    [styles.mobileContainer]: isMobile,
                    [styles.mobileContainerWithWindowBar]:
                        isMobile &&
                        (windowBarStyle === Platform.MACOS || windowBarStyle === Platform.WINDOWS),
                })}
                exit="closed"
                initial="closed"
                variants={containerVariants}
            >
                {children}
            </motion.div>
        );
    },
);

VisualizerContainer.displayName = 'VisualizerContainer';

export const FullScreenVisualizer = () => {
    const { modals } = useModals();
    const { setStore } = useFullScreenPlayerStoreActions();
    const visualizerExpanded = useFullScreenPlayerStore((state) => state.visualizerExpanded);
    const visualizerReturnToPlayer = useFullScreenPlayerStore(
        (state) => state.visualizerReturnToPlayer,
    );
    const { windowBarStyle } = useWindowSettings();
    const visualizerAudioEnabled = useVisualizerAudioEnabled();
    const isMobile = useIsMobile();

    const location = useLocation();
    const isOpenedRef = useRef<boolean | null>(null);

    const handleCloseVisualizer = () => {
        if (document.fullscreenElement) return;

        setStore({
            expanded: visualizerReturnToPlayer,
            visualizerExpanded: false,
            visualizerReturnToPlayer: false,
        });
    };

    useHotkeys(
        visualizerExpanded && modals.length === 0 ? [['Escape', handleCloseVisualizer]] : [],
    );

    // Flag the root element so F11 fullscreen can hide the window bar and playerbar
    // while keeping the root LiquidGlassBackdrop visible in the top layer.
    useEffect(() => {
        document.documentElement.dataset.visualizerFullscreen = 'true';
        return () => {
            delete document.documentElement.dataset.visualizerFullscreen;
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
            }
        };
    }, []);

    useLayoutEffect(() => {
        if (isOpenedRef.current !== null) {
            setStore({ visualizerExpanded: false, visualizerReturnToPlayer: false });
        }

        isOpenedRef.current = true;
    }, [location, setStore]);

    return (
        <VisualizerContainer isMobile={isMobile} windowBarStyle={windowBarStyle}>
            <div className={styles.visualizerContainer}>
                <div className={styles.visualizerLayer}>
                    {visualizerAudioEnabled ? (
                        <Suspense fallback={<></>}>
                            <AudioMotionAnalyzerVisualizer />
                        </Suspense>
                    ) : null}
                </div>
                <FullScreenVisualizerSongInfo />
            </div>
        </VisualizerContainer>
    );
};

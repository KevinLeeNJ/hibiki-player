import { useModals } from '@mantine/modals';
import clsx from 'clsx';
import { motion, Variants } from 'motion/react';
import { lazy, memo, ReactNode, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import styles from './full-screen-visualizer.module.css';

import { FullScreenVisualizerSongInfo } from '/@/renderer/features/player/components/full-screen-visualizer-song-info';
import { useVisualizerAudioEnabled } from '/@/renderer/features/player/hooks/use-visualizer-audio-enabled';
import { VISUALIZER_FULLSCREEN_TARGET_ID } from '/@/renderer/hooks/use-fullscreen-toggle';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
} from '/@/renderer/store/full-screen-player.store';
import { useSettingsStore, useWindowSettings } from '/@/renderer/store/settings.store';
import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';
import { Platform } from '/@/shared/types/types';

const AudioMotionAnalyzerVisualizer = lazy(() =>
    import('../../visualizer/components/audiomotionanalyzer/visualizer').then((module) => ({
        default: module.Visualizer,
    })),
);

const ButterchurnVisualizer = lazy(() =>
    import('../../visualizer/components/butternchurn/visualizer').then((module) => ({
        default: module.Visualizer,
    })),
);

const containerVariants: Variants = {
    closed: {
        opacity: 0,
        scale: 0.985,
        transition: {
            duration: 0.26,
            ease: LIQUID_EASE,
        },
        y: 14,
    },
    open: {
        opacity: 1,
        scale: 1,
        transition: {
            duration: 0.32,
            ease: LIQUID_EASE,
        },
        y: 0,
    },
};

interface VisualizerContainerProps {
    children: ReactNode;
    isMobile?: boolean;
    windowBarStyle: Platform;
}

const VisualizerContainer = memo(
    ({ children, isMobile, windowBarStyle }: VisualizerContainerProps) => {
        const hasWindowBar =
            windowBarStyle === Platform.WINDOWS || windowBarStyle === Platform.MACOS;
        return (
            <motion.div
                animate="open"
                className={clsx(styles.container, {
                    [styles.mobileContainer]: isMobile,
                    [styles.mobileContainerWithWindowBar]: isMobile && hasWindowBar,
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
    const { visualizerExpanded, visualizerReturnToPlayer } = useFullScreenPlayerStore();
    const { windowBarStyle } = useWindowSettings();
    const visualizerAudioEnabled = useVisualizerAudioEnabled();
    const visualizerType = useSettingsStore((store) => store.visualizer.type);
    const isMobile = useIsMobile();

    const location = useLocation();
    const isOpenedRef = useRef<boolean | null>(null);

    const handleCloseVisualizer = () => {
        // While fullscreen, Escape is the browser's own "leave fullscreen" gesture.
        // Let it drop back to the expanded-but-windowed visualizer instead of closing.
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

    // Never leave the window stuck in fullscreen if the visualizer goes away while
    // fullscreened (route change, close button, etc.).
    useEffect(() => {
        return () => {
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
            <div className={styles.visualizerContainer} id={VISUALIZER_FULLSCREEN_TARGET_ID}>
                {visualizerAudioEnabled ? (
                    <Suspense fallback={<></>}>
                        {visualizerType === 'butterchurn' ? (
                            <ButterchurnVisualizer />
                        ) : (
                            <AudioMotionAnalyzerVisualizer />
                        )}
                    </Suspense>
                ) : null}
                <FullScreenVisualizerSongInfo />
            </div>
        </VisualizerContainer>
    );
};

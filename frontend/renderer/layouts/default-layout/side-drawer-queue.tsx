import { AnimatePresence, motion, Variants } from 'motion/react';
import { useCallback } from 'react';
import { useLocation } from 'react-router';

import styles from './side-drawer-queue.module.css';

import { DrawerPlayQueue } from '/@/renderer/features/now-playing/components/drawer-play-queue';
import { AppRoute } from '/@/renderer/router/routes';
import { useAppStore } from '/@/renderer/store';
import {
    LIQUID_EASE,
    LIQUID_PANEL_ENTER,
    LIQUID_PANEL_EXIT,
} from '/@/shared/components/animations/animation-props';
import { Icon } from '/@/shared/components/icon/icon';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';
import { useTimeout } from '/@/shared/hooks/use-timeout';
import { Platform } from '/@/shared/types/types';

const queueDrawerVariants: Variants = {
    closed: (windowBarStyle) => ({
        height:
            windowBarStyle === Platform.WINDOWS || Platform.MACOS
                ? 'calc(100vh - 205px)'
                : 'calc(100vh - 175px)',
        opacity: 0,
        position: 'absolute',
        right: '20px',
        scale: 0.985,
        top: '75px',
        transition: LIQUID_PANEL_EXIT,
        width: '450px',
        x: 36,
    }),
    open: (windowBarStyle) => ({
        height:
            windowBarStyle === Platform.WINDOWS || Platform.MACOS
                ? 'calc(100vh - 205px)'
                : 'calc(100vh - 175px)',
        opacity: 1,
        position: 'absolute',
        right: '20px',
        scale: 1,
        top: '75px',
        transition: LIQUID_PANEL_ENTER,
        width: '450px',
        x: 0,
        zIndex: 120,
    }),
};

const queueDrawerButtonVariants: Variants = {
    hidden: {
        opacity: 0,
        transition: { duration: 0.16, ease: LIQUID_EASE },
        x: 16,
    },
    visible: {
        opacity: 0.5,
        transition: { duration: 0.2, ease: LIQUID_EASE },
        x: 0,
    },
};

export const SideDrawerQueue = () => {
    const location = useLocation();
    const [drawer, drawerHandler] = useDisclosure(false);
    const rightExpanded = useAppStore((state) => state.sidebar.rightExpanded);

    const drawerTimeout = useTimeout(() => drawerHandler.open(), 500);

    const handleEnterDrawerButton = useCallback(() => {
        drawerTimeout.start();
    }, [drawerTimeout]);

    const handleLeaveDrawerButton = useCallback(() => {
        drawerTimeout.clear();
    }, [drawerTimeout]);

    const isQueueDrawerButtonVisible =
        !rightExpanded && !drawer && location.pathname !== AppRoute.NOW_PLAYING;

    return (
        <AnimatePresence initial={false} mode="wait">
            {isQueueDrawerButtonVisible && (
                <motion.div
                    animate="visible"
                    className={styles.queueDrawerArea}
                    exit="hidden"
                    initial="hidden"
                    key="queue-drawer-button"
                    onMouseEnter={handleEnterDrawerButton}
                    onMouseLeave={handleLeaveDrawerButton}
                    variants={queueDrawerButtonVariants}
                    whileHover={{ opacity: 1, scale: 2, transition: { duration: 0.5 } }}
                >
                    <Icon icon="arrowLeftToLine" size="lg" />
                </motion.div>
            )}

            {drawer && (
                <motion.div
                    animate="open"
                    className={styles.queueDrawer}
                    exit="closed"
                    initial="closed"
                    key="queue-drawer"
                    onMouseLeave={() => {
                        // The drawer will close due to the delay when setting isReorderingQueue
                        setTimeout(() => {
                            if (useAppStore.getState().isReorderingQueue) return;
                            drawerHandler.close();
                        }, 50);
                    }}
                    variants={queueDrawerVariants}
                >
                    <DrawerPlayQueue />
                </motion.div>
            )}
        </AnimatePresence>
    );
};

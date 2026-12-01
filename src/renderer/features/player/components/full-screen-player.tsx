import clsx from 'clsx';
import { motion, Variants } from 'motion/react';
import { memo, ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import styles from './full-screen-player.module.css';

import { FullScreenPlayerImage } from '/@/renderer/features/player/components/full-screen-player-image';
import {
    FullScreenPlayerControls,
    FullScreenPlayerQueue,
} from '/@/renderer/features/player/components/full-screen-player-queue';
import { SharedFullscreenPlayerSettings } from '/@/renderer/features/player/components/shared-full-screen-player-settings';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useFullScreenPlayerStore, useFullScreenPlayerStoreActions } from '/@/renderer/store';
import { useAmbientBackdropStore } from '/@/renderer/store/ambient-backdrop.store';
import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';
import { Group } from '/@/shared/components/group/group';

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

interface PlayerContainerProps {
    children: ReactNode;
}

const PlayerContainer = memo(({ children }: PlayerContainerProps) => {
    return (
        <motion.div
            animate="open"
            className={styles.container}
            exit="closed"
            initial="closed"
            variants={containerVariants}
        >
            {children}
        </motion.div>
    );
});

PlayerContainer.displayName = 'PlayerContainer';

export const FullScreenPlayer = () => {
    const { activeTab } = useFullScreenPlayerStore();
    const { setStore } = useFullScreenPlayerStoreActions();
    const hasActiveModule =
        activeTab === 'queue' ||
        activeTab === 'related' ||
        activeTab === 'lyrics' ||
        activeTab === 'visualizer';

    const isRadioActive = useIsRadioActive();
    const { currentStationArt } = useRadioPlayer();
    const fallbackImageId = isRadioActive ? currentStationArt?.imageId : undefined;
    const setFallbackImageId = useAmbientBackdropStore((state) => state.setFallbackImageId);

    useEffect(() => {
        if (!fallbackImageId) {
            return;
        }
        setFallbackImageId(fallbackImageId);
        return () => {
            if (useAmbientBackdropStore.getState().fallbackImageId === fallbackImageId) {
                setFallbackImageId(null);
            }
        };
    }, [fallbackImageId, setFallbackImageId]);

    const location = useLocation();
    const isOpenedRef = useRef<boolean | null>(null);

    useLayoutEffect(() => {
        if (isOpenedRef.current !== null) {
            setStore({ expanded: false });
        }

        isOpenedRef.current = true;
    }, [location, setStore]);

    return (
        <PlayerContainer>
            <Group
                className="full-screen-player-controls-container"
                gap="sm"
                p="0.5rem"
                pos="absolute"
                style={{
                    background: 'transparent',
                    left: 0,
                    top: 0,
                }}
            >
                <SharedFullscreenPlayerSettings />
            </Group>
            <div className={styles.responsiveContainer}>
                <div
                    className={clsx(styles.imageColumn, {
                        [styles.imageColumnFull]: !hasActiveModule,
                    })}
                >
                    <FullScreenPlayerImage />
                </div>
                <FullScreenPlayerQueue />
            </div>
            <FullScreenPlayerControls />
        </PlayerContainer>
    );
};

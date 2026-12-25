import clsx from 'clsx';
import { TransitionEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import styles from './full-screen-player.module.css';

import { FullScreenPlayerImage } from '/@/renderer/features/player/components/full-screen-player-image';
import {
    FullScreenPlayerControls,
    FullScreenPlayerQueue,
} from '/@/renderer/features/player/components/full-screen-player-queue';
import { SharedFullscreenPlayerSettings } from '/@/renderer/features/player/components/shared-full-screen-player-settings';
import { useFullScreenPlayerStore, useFullScreenPlayerStoreActions } from '/@/renderer/store';
import { Group } from '/@/shared/components/group/group';

type TransitionPhase = 'closed' | 'entering' | 'exiting' | 'open';

const ENTER_SETTLE_FALLBACK_MS = 170;
const EXIT_SETTLE_FALLBACK_MS = 150;

interface FullScreenPlayerProps {
    expanded?: boolean;
}

export const FullScreenPlayer = ({ expanded = true }: FullScreenPlayerProps) => {
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const { setStore } = useFullScreenPlayerStoreActions();
    const hasActiveModule =
        activeTab === 'queue' ||
        activeTab === 'related' ||
        activeTab === 'lyrics' ||
        activeTab === 'visualizer';

    const containerRef = useRef<HTMLDivElement | null>(null);
    const hasExpandedOnceRef = useRef(false);
    const settleTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const [phase, setPhase] = useState<TransitionPhase>(() => (expanded ? 'entering' : 'closed'));
    const [isTransitioning, setIsTransitioning] = useState(expanded);
    const phaseRef = useRef<TransitionPhase>(phase);
    phaseRef.current = phase;

    const clearSettleTimer = useCallback(() => {
        if (settleTimerRef.current !== null) {
            clearTimeout(settleTimerRef.current);
            settleTimerRef.current = null;
        }
    }, []);

    useEffect(() => {
        clearSettleTimer();

        if (expanded) {
            setPhase('entering');
            setIsTransitioning(true);
            const isFirstOpen = !hasExpandedOnceRef.current;
            hasExpandedOnceRef.current = true;

            let raf1: null | number = null;
            let raf2: null | number = null;

            const startOpenTransition = () => {
                setPhase('open');
                settleTimerRef.current = setTimeout(() => {
                    settleTimerRef.current = null;
                    setIsTransitioning(false);
                }, ENTER_SETTLE_FALLBACK_MS);
            };

            raf1 = requestAnimationFrame(() => {
                raf1 = null;
                if (isFirstOpen) {
                    // Double-rAF on initial mount lets AMLL finish its synchronous layout pass
                    // before the compositor transition clock begins.
                    raf2 = requestAnimationFrame(() => {
                        raf2 = null;
                        startOpenTransition();
                    });
                } else {
                    startOpenTransition();
                }
            });

            return () => {
                if (raf1 !== null) cancelAnimationFrame(raf1);
                if (raf2 !== null) cancelAnimationFrame(raf2);
                clearSettleTimer();
            };
        }

        if (phaseRef.current === 'closed') {
            setIsTransitioning(false);
            return undefined;
        }

        setPhase('exiting');
        setIsTransitioning(true);
        settleTimerRef.current = setTimeout(() => {
            settleTimerRef.current = null;
            setPhase('closed');
            setIsTransitioning(false);
        }, EXIT_SETTLE_FALLBACK_MS);

        return clearSettleTimer;
    }, [clearSettleTimer, expanded]);

    const handleTransitionEnd = useCallback(
        (event: TransitionEvent<HTMLDivElement>) => {
            if (event.target !== containerRef.current || event.propertyName !== 'opacity') {
                return;
            }

            if (phaseRef.current === 'open') {
                clearSettleTimer();
                setIsTransitioning(false);
            } else if (phaseRef.current === 'exiting') {
                clearSettleTimer();
                setPhase('closed');
                setIsTransitioning(false);
            }
        },
        [clearSettleTimer],
    );

    const location = useLocation();
    const prevLocationKeyRef = useRef(location.key);

    useLayoutEffect(() => {
        if (prevLocationKeyRef.current !== location.key) {
            prevLocationKeyRef.current = location.key;
            if (expanded) {
                setStore({ expanded: false });
            }
        }
    }, [expanded, location.key, setStore]);

    return (
        <div
            aria-hidden={phase === 'closed'}
            className={styles.container}
            data-state={phase}
            data-transitioning={isTransitioning ? 'true' : undefined}
            onTransitionEnd={handleTransitionEnd}
            ref={containerRef}
        >
            <Group
                className="full-screen-player-controls-container"
                data-tour="fullscreen-settings"
                gap="xs"
                pos="absolute"
                style={{
                    left: '0.5rem',
                    top: '0.5rem',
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
                    <FullScreenPlayerImage isVisible={phase !== 'closed'} />
                </div>
                <FullScreenPlayerQueue isExpanded={expanded} isVisible={phase !== 'closed'} />
            </div>
            <FullScreenPlayerControls />
        </div>
    );
};

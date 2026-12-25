import clsx from 'clsx';
import { forwardRef, lazy, Ref, Suspense, useEffect, useState } from 'react';

import styles from './right-sidebar.module.css';

import { useSidebarPanels } from '/@/renderer/features/now-playing/hooks/use-sidebar-panels';
import { ResizeHandle } from '/@/renderer/features/shared/components/resize-handle';
import { useAppStore, useSideQueueType } from '/@/renderer/store';

const SidebarPlayQueue = lazy(() =>
    import('/@/renderer/features/now-playing/components/sidebar-play-queue').then((module) => ({
        default: module.SidebarPlayQueue,
    })),
);

interface RightSidebarProps {
    isResizing: boolean;
    startResizing: (direction: 'left' | 'right', mouseEvent?: MouseEvent) => void;
}

export const RightSidebar = forwardRef(
    (
        { isResizing: isResizingRight, startResizing }: RightSidebarProps,
        ref: Ref<HTMLDivElement>,
    ) => {
        const rightExpanded = useAppStore((state) => state.sidebar.rightExpanded);
        const sideQueueType = useSideQueueType();
        const sidebarPanels = useSidebarPanels();

        const showRightSidebar =
            rightExpanded && sideQueueType === 'sideQueue' && sidebarPanels.length > 0;
        const [isRendered, setIsRendered] = useState(showRightSidebar);

        useEffect(() => {
            if (showRightSidebar) {
                setIsRendered(true);
                return undefined;
            }

            const timeoutId = setTimeout(() => {
                setIsRendered(false);
            }, 320);

            return () => clearTimeout(timeoutId);
        }, [showRightSidebar]);

        return (
            <aside
                aria-hidden={!showRightSidebar}
                className={clsx(styles.rightSidebarContainer, {
                    [styles.open]: showRightSidebar,
                    [styles.resizing]: isResizingRight,
                })}
                id="sidebar-queue"
                onTransitionEnd={(e) => {
                    if (e.target === e.currentTarget && e.propertyName === 'width') {
                        if (!showRightSidebar) {
                            setIsRendered(false);
                        }
                    }
                }}
            >
                <ResizeHandle
                    isResizing={isResizingRight}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        startResizing('right', e.nativeEvent);
                    }}
                    placement="left"
                    ref={ref}
                />
                {isRendered && (
                    <div className={styles.rightSidebarInner}>
                        <Suspense fallback={null}>
                            <SidebarPlayQueue />
                        </Suspense>
                    </div>
                )}
            </aside>
        );
    },
);

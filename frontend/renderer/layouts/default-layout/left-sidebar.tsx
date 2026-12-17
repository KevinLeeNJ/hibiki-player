import clsx from 'clsx';
import { motion } from 'motion/react';
import { lazy, Suspense, useRef } from 'react';

import styles from './left-sidebar.module.css';

import { ResizeHandle } from '/@/renderer/features/shared/components/resize-handle';
import { useAppStore } from '/@/renderer/store';
import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';

const CollapsedSidebar = lazy(() =>
    import('/@/renderer/features/sidebar/components/collapsed-sidebar').then((module) => ({
        default: module.CollapsedSidebar,
    })),
);

const Sidebar = lazy(() =>
    import('/@/renderer/features/sidebar/components/sidebar').then((module) => ({
        default: module.Sidebar,
    })),
);

interface LeftSidebarProps {
    isResizing: boolean;
    startResizing: (direction: 'left' | 'right', mouseEvent?: MouseEvent) => void;
}

export const LeftSidebar = ({ isResizing, startResizing }: LeftSidebarProps) => {
    const sidebarRef = useRef<HTMLDivElement | null>(null);
    const collapsed = useAppStore((state) => state.sidebar.collapsed);

    return (
        <aside
            className={clsx(styles.container, {
                [styles.collapsed]: collapsed,
                [styles.resizing]: isResizing,
            })}
            id="sidebar"
        >
            <ResizeHandle
                isResizing={isResizing}
                onMouseDown={(e) => {
                    e.preventDefault();
                    startResizing('left');
                }}
                placement="right"
                ref={sidebarRef}
            />
            <motion.div
                animate={{ opacity: 1 }}
                initial={{ opacity: 0 }}
                key={collapsed ? 'collapsed' : 'expanded'}
                style={{ height: '100%' }}
                transition={{ duration: 0.2, ease: LIQUID_EASE }}
            >
                <Suspense fallback={<></>}>
                    {collapsed ? <CollapsedSidebar /> : <Sidebar />}
                </Suspense>
            </motion.div>
        </aside>
    );
};

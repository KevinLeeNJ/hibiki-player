import { motion } from 'motion/react';
import { ReactNode } from 'react';

import styles from './expanded-list-container.module.css';

import {
    LIQUID_PANEL_ENTER,
    LIQUID_PANEL_EXIT,
} from '/@/shared/components/animations/animation-props';

const EXPANDED_HEIGHT = 300;

export interface ExpandedListContainerProps {
    children: ReactNode;
}

export const ExpandedListContainer = ({ children }: ExpandedListContainerProps) => {
    return (
        <motion.div
            animate={{ height: EXPANDED_HEIGHT, opacity: 1, transition: LIQUID_PANEL_ENTER }}
            className={styles.listExpandedContainer}
            exit={{ height: 0, opacity: 0, transition: LIQUID_PANEL_EXIT }}
            initial={{ height: 0, opacity: 0 }}
            style={{
                overflow: 'auto',
            }}
        >
            {children}
        </motion.div>
    );
};

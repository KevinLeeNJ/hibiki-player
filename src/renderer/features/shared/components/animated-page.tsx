import type { ReactNode, Ref } from 'react';

import { motion, useReducedMotion } from 'motion/react';
import { forwardRef } from 'react';

import styles from './animated-page.module.css';

import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';

interface AnimatedPageProps {
    children: ReactNode;
}

export const AnimatedPage = forwardRef(
    ({ children }: AnimatedPageProps, ref: Ref<HTMLDivElement>) => {
        const prefersReducedMotion = useReducedMotion();

        return (
            <motion.main
                animate={{ opacity: 1, y: 0 }}
                className={styles.animatedPage}
                exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
                initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 5 }}
                ref={ref}
                transition={{
                    duration: prefersReducedMotion ? 0.08 : 0.14,
                    ease: LIQUID_EASE,
                }}
            >
                {children}
            </motion.main>
        );
    },
);

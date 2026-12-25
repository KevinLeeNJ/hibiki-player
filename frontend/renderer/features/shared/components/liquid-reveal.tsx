import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ReactNode } from 'react';

import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';

interface LiquidRevealProps {
    children: ReactNode;
    className?: string;
    duration?: number;
    revealKey?: string;
    show: boolean;
}

export function LiquidReveal({
    children,
    className,
    duration = 0.28,
    revealKey = 'content',
    show,
}: LiquidRevealProps) {
    const prefersReducedMotion = useReducedMotion();

    return (
        <AnimatePresence initial={false}>
            {show && (
                <motion.div
                    animate={{
                        opacity: 1,
                        y: 0,
                    }}
                    className={className}
                    exit={{
                        opacity: 0,
                        transition: {
                            duration: prefersReducedMotion ? 0 : 0.16,
                            ease: LIQUID_EASE,
                        },
                        y: prefersReducedMotion ? 0 : -4,
                    }}
                    initial={{
                        opacity: 0,
                        y: prefersReducedMotion ? 0 : 6,
                    }}
                    key={revealKey}
                    transition={{
                        duration: prefersReducedMotion ? 0 : duration,
                        ease: LIQUID_EASE,
                    }}
                >
                    {children}
                </motion.div>
            )}
        </AnimatePresence>
    );
}

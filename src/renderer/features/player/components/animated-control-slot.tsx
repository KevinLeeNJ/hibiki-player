import { AnimatePresence, motion } from 'motion/react';
import { ReactNode } from 'react';

import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';

interface AnimatedControlSlotProps {
    children: ReactNode;
    gap?: number;
    isVisible: boolean;
    slotKey: string;
}

const SLOT_TRANSITION = { duration: 0.22, ease: LIQUID_EASE } as const;

/**
 * Animates a toolbar control in and out without snapping adjacent buttons or leaving stray gaps.
 * Keeps overflow visible on the outer wrapper so CSS dividers remain intact while fading.
 */
export const AnimatedControlSlot = ({
    children,
    gap = 10,
    isVisible,
    slotKey,
}: AnimatedControlSlotProps) => {
    const hiddenState = {
        marginRight: -gap,
        opacity: 0,
        pointerEvents: 'none' as const,
        scale: 0.72,
        width: 0,
    };

    return (
        <AnimatePresence initial={false}>
            {isVisible && (
                <motion.div
                    animate={{
                        marginRight: 0,
                        opacity: 1,
                        pointerEvents: 'auto',
                        scale: 1,
                        width: 'auto',
                    }}
                    exit={hiddenState}
                    initial={hiddenState}
                    key={slotKey}
                    style={{
                        alignItems: 'center',
                        display: 'inline-flex',
                        flexShrink: 0,
                        justifyContent: 'center',
                        transformOrigin: 'center',
                    }}
                    transition={SLOT_TRANSITION}
                >
                    <div
                        style={{
                            alignItems: 'center',
                            display: 'inline-flex',
                            justifyContent: 'center',
                            overflow: 'hidden',
                            width: '100%',
                        }}
                    >
                        {children}
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
};

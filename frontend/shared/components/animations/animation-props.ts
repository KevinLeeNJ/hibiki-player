import type { MotionProps } from 'motion/react';

export const LIQUID_EASE = [0.22, 1, 0.36, 1] as const;

export const LIQUID_EASE_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)';

export const LIQUID_TRANSITION = {
    duration: 0.24,
    ease: LIQUID_EASE,
} as const;

export const LIQUID_PANEL_ENTER = {
    duration: 0.28,
    ease: LIQUID_EASE,
} as const;

export const LIQUID_PANEL_EXIT = {
    duration: 0.22,
    ease: LIQUID_EASE,
} as const;

export const LIQUID_MODAL_TRANSITION_PROPS = {
    duration: 240,
    exitDuration: 180,
    timingFunction: LIQUID_EASE_CSS,
    transition: 'pop' as const,
} as const;

export const LIQUID_DRAWER_TRANSITION_PROPS = {
    duration: 280,
    exitDuration: 220,
    timingFunction: LIQUID_EASE_CSS,
} as const;

export const LIQUID_OVERLAY_TRANSITION_PROPS = {
    duration: 180,
    exitDuration: 140,
    timingFunction: LIQUID_EASE_CSS,
} as const;

const fadeIn: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0 },
        show: { opacity: 1 },
    },
};

const fadeOut: MotionProps = {
    animate: 'hidden',
    exit: 'show',
    initial: 'show',
    transition: { duration: 0.2, ease: LIQUID_EASE },
    variants: {
        hidden: { opacity: 0 },
        show: { opacity: 1 },
    },
};

const slideInLeft: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'initial',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, x: -14 },
        initial: { opacity: 0, x: -14 },
        show: { opacity: 1, x: 0 },
    },
};

const slideOutLeft: MotionProps = {
    animate: 'hidden',
    exit: 'show',
    initial: 'initial',
    transition: { duration: 0.2, ease: LIQUID_EASE },
    variants: {
        hidden: { opacity: 0, x: -14 },
        initial: { opacity: 1, x: 0 },
        show: { opacity: 1, x: 0 },
    },
};

const slideInRight: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'initial',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, x: 14 },
        initial: { opacity: 0, x: 14 },
        show: { opacity: 1, x: 0 },
    },
};

const slideOutRight: MotionProps = {
    animate: 'hidden',
    exit: 'show',
    initial: 'show',
    transition: { duration: 0.2, ease: LIQUID_EASE },
    variants: {
        hidden: { opacity: 0, x: 14 },
        initial: { opacity: 1, x: 0 },
        show: { opacity: 1, x: 0 },
    },
};

const slideInUp: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, y: 12 },
        show: { opacity: 1, y: 0 },
    },
};

const slideOutUp: MotionProps = {
    animate: 'hidden',
    exit: 'show',
    initial: 'initial',
    transition: { duration: 0.2, ease: LIQUID_EASE },
    variants: {
        hidden: { opacity: 0, y: 12 },
        initial: { opacity: 1, y: 0 },
        show: { opacity: 1, y: 0 },
    },
};

const slideInDown: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'initial',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, y: -12 },
        initial: { opacity: 0, y: -12 },
        show: { opacity: 1, y: 0 },
    },
};

const slideOutDown: MotionProps = {
    animate: 'hidden',
    exit: 'show',
    initial: 'show',
    transition: { duration: 0.2, ease: LIQUID_EASE },
    variants: {
        hidden: { opacity: 0, y: -10 },
        show: { opacity: 1, y: 0 },
    },
};

const scale: MotionProps = {
    animate: { opacity: 1, scale: 1 },
    exit: 'hidden',
    initial: 'hidden',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, scale: 0.96 },
        show: { opacity: 1, scale: 1 },
    },
};

const rotate: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.3 },
    variants: {
        hidden: { rotate: 0 },
        show: { rotate: 360 },
    },
};

const bounce: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.3, times: [0, 0.5, 1] },
    variants: {
        hidden: { y: [0, -30, 0] },
        show: { y: 0 },
    },
};

const pulse: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 1, repeat: Infinity },
    variants: {
        hidden: { scale: [1, 1.1, 1] },
        show: { scale: 1 },
    },
};

const shake: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.3 },
    variants: {
        hidden: { x: [-10, 10, -10, 10, 0] },
        show: { x: 0 },
    },
};

const flip: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.3 },
    variants: {
        hidden: { rotateY: 0 },
        show: { rotateY: 360 },
    },
};

const zoomIn: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, scale: 0.96 },
        show: { opacity: 1, scale: 1 },
    },
};

const zoomOut: MotionProps = {
    animate: { opacity: 0, scale: 0.96 },
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.2, ease: LIQUID_EASE },
    variants: {
        hidden: { opacity: 0, scale: 0.96 },
        show: { opacity: 1, scale: 1 },
    },
};

const rotateIn: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.3 },
    variants: {
        hidden: { opacity: 0, rotate: -180 },
        show: { opacity: 1, rotate: 0 },
    },
};

const swing: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 1, repeat: Infinity },
    variants: {
        hidden: { rotate: [0, 15, -15, 0] },
        show: { rotate: 0 },
    },
};

const rubberBand: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.8 },
    variants: {
        hidden: { scaleX: [1, 1.25, 0.75, 1.15, 0.95, 1] },
        show: { scaleX: 1 },
    },
};

const fadeInUp: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, y: 10 },
        show: { opacity: 1, y: 0 },
    },
};

const fadeInDown: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: LIQUID_TRANSITION,
    variants: {
        hidden: { opacity: 0, y: -10 },
        show: { opacity: 1, y: 0 },
    },
};

const rotateScale: MotionProps = {
    animate: 'show',
    exit: 'hidden',
    initial: 'hidden',
    transition: { duration: 0.7 },
    variants: {
        hidden: { rotate: 0, scale: 1 },
        show: { rotate: 360, scale: 1.5 },
    },
};

export const animationProps = {
    bounce,
    fadeIn,
    fadeInDown,
    fadeInUp,
    fadeOut,
    flip,
    pulse,
    rotate,
    rotateIn,
    rotateScale,
    rubberBand,
    scale,
    shake,
    slideInDown,
    slideInLeft,
    slideInRight,
    slideInUp,
    slideOutDown,
    slideOutLeft,
    slideOutRight,
    slideOutUp,
    swing,
    zoomIn,
    zoomOut,
};

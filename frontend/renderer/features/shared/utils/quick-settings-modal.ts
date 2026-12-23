import { LIQUID_MODAL_TRANSITION_PROPS } from '/@/shared/components/animations/animation-props';

export const QUICK_SETTINGS_MODAL_PROPS = {
    centered: true,
    overlayProps: {
        backgroundOpacity: 0.35,
        blur: 6,
    },
    size: 'xl' as const,
    styles: {
        body: {
            padding: 0,
        },
        content: {
            maxHeight: '85vh',
            overflow: 'hidden',
        },
    },
    transitionProps: LIQUID_MODAL_TRANSITION_PROPS,
    withCloseButton: false,
};

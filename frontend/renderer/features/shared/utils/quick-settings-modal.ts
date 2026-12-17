import { LIQUID_MODAL_TRANSITION_PROPS } from '/@/shared/components/animations/animation-props';

export const QUICK_SETTINGS_MODAL_PROPS = {
    overlayProps: {
        backgroundOpacity: 0,
        blur: 0,
    },
    size: 'xl' as const,
    transitionProps: LIQUID_MODAL_TRANSITION_PROPS,
    withCloseButton: false,
};

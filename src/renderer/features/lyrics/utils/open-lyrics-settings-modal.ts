import { openContextModal } from '@mantine/modals';

import { LIQUID_MODAL_TRANSITION_PROPS } from '/@/shared/components/animations/animation-props';

export const openLyricsSettingsModal = (settingsKey: string = 'default') => {
    openContextModal({
        innerProps: { settingsKey },
        modal: 'lyricsSettings',
        overlayProps: {
            blur: 0,
            opacity: 0,
        },
        size: 'xl',
        transitionProps: LIQUID_MODAL_TRANSITION_PROPS,
        withCloseButton: false,
    });
};

import { openContextModal } from '@mantine/modals';

export const openFullScreenPlayerSettingsModal = () => {
    openContextModal({
        innerProps: {},
        modal: 'fullScreenPlayerSettings',
        overlayProps: {
            backgroundOpacity: 0,
            blur: 0,
        },
        size: 'xl',
        transitionProps: {
            duration: 120,
            exitDuration: 120,
            transition: 'fade',
        },
        withCloseButton: true,
    });
};

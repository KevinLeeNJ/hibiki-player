import { openContextModal } from '@mantine/modals';

import { QUICK_SETTINGS_MODAL_PROPS } from '/@/renderer/features/shared/utils/quick-settings-modal';

export const openVisualizerSettingsModal = () => {
    openContextModal({
        ...QUICK_SETTINGS_MODAL_PROPS,
        innerProps: {},
        modal: 'visualizerSettings',
        styles: {
            content: {
                maxHeight: '85vh',
                maxWidth: '580px',
                width: '100%',
            },
        },
    });
};

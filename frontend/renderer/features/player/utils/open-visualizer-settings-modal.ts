import { openContextModal } from '@mantine/modals';

import { QUICK_SETTINGS_MODAL_PROPS } from '/@/renderer/features/shared/utils/quick-settings-modal';

export const openVisualizerSettingsModal = () => {
    openContextModal({
        ...QUICK_SETTINGS_MODAL_PROPS,
        innerProps: {},
        modal: 'visualizerSettings',
        styles: {
            content: {
                height: '90%',
                maxWidth: '1400px',
                minHeight: '600px',
                width: '100%',
            },
        },
    });
};

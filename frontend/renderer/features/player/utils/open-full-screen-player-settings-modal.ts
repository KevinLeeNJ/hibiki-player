import { openContextModal } from '@mantine/modals';

import { QUICK_SETTINGS_MODAL_PROPS } from '/@/renderer/features/shared/utils/quick-settings-modal';

export const openFullScreenPlayerSettingsModal = () => {
    openContextModal({
        ...QUICK_SETTINGS_MODAL_PROPS,
        innerProps: {},
        modal: 'fullScreenPlayerSettings',
    });
};

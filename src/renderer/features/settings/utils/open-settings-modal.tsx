import { openContextModal } from '@mantine/modals';

import { SettingsHeader } from '/@/renderer/features/settings/components/settings-header';

export const openSettingsModal = () => {
    openContextModal({
        innerProps: {},
        modal: 'settings',
        overlayProps: {
            opacity: 1,
        },
        size: '60rem',
        styles: {
            body: {
                display: 'flex',
                flex: 1,
                flexDirection: 'column',
                minHeight: 0,
                overflow: 'hidden',
                padding: '0 0.75rem 0.75rem',
            },
            content: {
                display: 'flex',
                flexDirection: 'column',
                height: '85vh',
                maxHeight: '85vh',
                maxWidth: '90%',
                overflow: 'hidden',
                width: '100%',
            },
        },
        title: <SettingsHeader showUpdateAvailable />,
        transitionProps: {
            transition: 'pop',
        },
    });
};

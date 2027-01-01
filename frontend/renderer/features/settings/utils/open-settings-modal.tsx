import { openContextModal } from '@mantine/modals';

import { focusSettingsSection } from '/@/renderer/features/settings/utils/settings-section-focus';

export {
    consumePendingSettingsSectionId,
    focusSettingsSection,
    subscribeSettingsSectionFocus,
} from '/@/renderer/features/settings/utils/settings-section-focus';

export interface OpenSettingsModalOptions {
    sectionId?: string;
    tab?: string;
}

export const openSettingsModal = (options?: OpenSettingsModalOptions) => {
    if (options?.tab) {
        const targetTab = options.tab;
        void import('/@/renderer/store/settings.store').then(({ useSettingsStore }) => {
            useSettingsStore.getState().actions.setSettings({ tab: targetTab });
        });
    }
    if (options?.sectionId) {
        const targetSection = options.sectionId;
        void import('/@/renderer/features/settings/store/search.store').then(
            ({ useSettingSearchStore }) => {
                useSettingSearchStore.getState().setSearch('');
            },
        );
        focusSettingsSection(targetSection);
    }

    const alreadyOpen =
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[data-settings-modal="true"]'));
    if (alreadyOpen) {
        return;
    }

    void import('/@/renderer/features/settings/components/settings-header').then(
        ({ SettingsHeader }) => {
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
        },
    );
};

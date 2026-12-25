import { useModals } from '@mantine/modals';
import { useTranslation } from 'react-i18next';
import { shallow } from 'zustand/shallow';

import { SONG_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { AnimatedControlSlot } from '/@/renderer/features/player/components/animated-control-slot';
import { shouldShowFullscreenListConfig } from '/@/renderer/features/player/hooks/use-playerbar-control-visibility';
import { openFullScreenPlayerSettingsModal } from '/@/renderer/features/player/utils/open-full-screen-player-settings-modal';
import {
    ListConfigMenu,
    SONG_DISPLAY_TYPES,
} from '/@/renderer/features/shared/components/list-config-menu';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useFullScreenPlayerStore, useFullScreenPlayerStoreActions } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { ItemListKey, ListDisplayType } from '/@/shared/types/types';

export const SharedFullscreenPlayerSettings = () => {
    const { t } = useTranslation();
    const { modals } = useModals();
    const { activeTab, expanded } = useFullScreenPlayerStore(
        (state) => ({ activeTab: state.activeTab, expanded: state.expanded }),
        shallow,
    );
    const { setStore } = useFullScreenPlayerStoreActions();

    const handleToggleFullScreenPlayer = () => {
        setStore({
            expanded: !expanded,
        });
    };

    useHotkeys(expanded && modals.length === 0 ? [['Escape', handleToggleFullScreenPlayer]] : []);

    return (
        <>
            <ActionIcon
                icon="arrowDownS"
                iconProps={{ size: 'lg' }}
                onClick={handleToggleFullScreenPlayer}
                tooltip={{ label: t('common.minimize') }}
                variant="subtle"
            />
            <ActionIcon
                icon="settings2"
                iconProps={{ size: 'lg' }}
                onClick={openFullScreenPlayerSettingsModal}
                tooltip={{ label: t('common.configure') }}
                variant="subtle"
            />
            <AnimatedControlSlot
                gap={12}
                isVisible={shouldShowFullscreenListConfig(activeTab)}
                slotKey="fullscreen-list-config"
            >
                <ListConfigMenu
                    buttonProps={{
                        variant: 'subtle',
                    }}
                    displayTypes={[
                        { hidden: true, value: ListDisplayType.GRID },
                        ...SONG_DISPLAY_TYPES,
                    ]}
                    listKey={ItemListKey.FULL_SCREEN}
                    optionsConfig={{
                        table: {
                            itemsPerPage: { hidden: true },
                            pagination: { hidden: true },
                        },
                    }}
                    tableColumnsData={SONG_TABLE_COLUMNS}
                />
            </AnimatedControlSlot>
        </>
    );
};

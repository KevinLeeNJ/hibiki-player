import { useNavigate } from 'react-router';

import styles from './action-bar.module.css';
import { InlineSidebarSearch } from './inline-sidebar-search';

import { useScanStatus } from '/@/renderer/features/shared/hooks/use-scan-status';
import { AppMenu } from '/@/renderer/features/titlebar/components/app-menu';
import { Button } from '/@/shared/components/button/button';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';

export const ActionBar = () => {
    const { isScanning } = useScanStatus();

    return (
        <div className={styles.container} data-tauri-drag-region="deep">
            <div className={styles.actionRow}>
                <InlineSidebarSearch />
                <div className={styles.controlsGroup}>
                    <span aria-hidden="true" className={styles.divider} />
                    <DropdownMenu position="bottom-start">
                        <DropdownMenu.Target>
                            <Button data-tour="settings-entry" p="0">
                                <Icon
                                    animate={isScanning ? 'spin' : undefined}
                                    icon={isScanning ? 'spinner' : 'menu'}
                                    size="lg"
                                />
                            </Button>
                        </DropdownMenu.Target>
                        <DropdownMenu.Dropdown>
                            <AppMenu />
                        </DropdownMenu.Dropdown>
                    </DropdownMenu>
                    <span aria-hidden="true" className={styles.divider} />
                    <NavigateButtons />
                </div>
            </div>
        </div>
    );
};

const NavigateButtons = () => {
    const navigate = useNavigate();

    return (
        <>
            <Button onClick={() => navigate(-1)} p="0">
                <Icon icon="arrowLeftS" size="lg" />
            </Button>
            <span aria-hidden="true" className={styles.divider} />
            <Button onClick={() => navigate(1)} p="0">
                <Icon icon="arrowRightS" size="lg" />
            </Button>
        </>
    );
};

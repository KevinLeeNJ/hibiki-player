import type { ReactNode } from 'react';

import styles from './titlebar.module.css';

import { WindowControls } from '/@/renderer/features/window-controls/components/window-controls';
import { Group } from '/@/shared/components/group/group';

interface TitlebarProps {
    children?: ReactNode;
}

export const Titlebar = ({ children }: TitlebarProps) => {
    return (
        <>
            <div className={styles.titlebarContainer} data-tauri-drag-region>
                <div className={styles.right} data-tauri-drag-region>
                    {children}
                    <Group gap="xs">
                        <WindowControls />
                    </Group>
                </div>
            </div>
        </>
    );
};

import type { PlatformWindowBarProps } from '../types';

import styles from '/@/renderer/layouts/window-bar.module.css';
import { Text } from '/@/shared/components/text/text';

export const PlatformWindowBar = ({ title }: PlatformWindowBarProps) => {
    return (
        <div className={styles.windowBar}>
            <div className={styles.macosContainer} data-tauri-drag-region>
                <div className={styles.playerStatusContainer} data-tauri-drag-region>
                    <Text
                        className={styles.playerStatusText}
                        data-tauri-drag-region
                        overflow="hidden"
                        size="sm"
                    >
                        {title}
                    </Text>
                </div>
            </div>
        </div>
    );
};

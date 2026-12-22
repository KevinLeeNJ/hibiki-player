import clsx from 'clsx';
import { RiCheckboxBlankLine, RiCloseLine, RiSubtractLine } from 'react-icons/ri';

import type { PlatformWindowBarProps } from '../types';

import appIcon from '../../../../../assets/icons/32x32.png';

import styles from '/@/renderer/layouts/window-bar.module.css';
import { Text } from '/@/shared/components/text/text';

export const PlatformWindowBar = ({ controls, title }: PlatformWindowBarProps) => {
    const { handleClose, handleMaximize, handleMinimize } = controls;

    return (
        <div className={styles.windowBar}>
            <div className={styles.windowsContainer} data-tauri-drag-region>
                <div className={styles.playerStatusContainer} data-tauri-drag-region>
                    <img alt="" height={16} src={appIcon} style={{ flexShrink: 0 }} width={16} />
                    <Text
                        className={styles.playerStatusText}
                        data-tauri-drag-region
                        overflow="hidden"
                        size="sm"
                    >
                        {title}
                    </Text>
                </div>
                <div className={styles.windowsButtonGroup}>
                    <div className={styles.windowsButton} onClick={handleMinimize} role="button">
                        <RiSubtractLine size={19} />
                    </div>
                    <div className={styles.windowsButton} onClick={handleMaximize} role="button">
                        <RiCheckboxBlankLine size={13} />
                    </div>
                    <div
                        className={clsx(styles.windowsButton, styles.exit)}
                        onClick={handleClose}
                        role="button"
                    >
                        <RiCloseLine size={19} />
                    </div>
                </div>
            </div>
        </div>
    );
};

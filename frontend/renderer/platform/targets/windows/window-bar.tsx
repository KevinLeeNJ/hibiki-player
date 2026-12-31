import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { RiCheckboxBlankLine, RiCloseLine, RiSubtractLine } from 'react-icons/ri';

import type { PlatformWindowBarProps } from '../types';

import appIcon from '../../../../../assets/icons/32x32.png';

import styles from '/@/renderer/layouts/window-bar.module.css';
import { Text } from '/@/shared/components/text/text';

export const PlatformWindowBar = ({ controls, title }: PlatformWindowBarProps) => {
    const { t } = useTranslation();
    const { handleClose, handleMaximize, handleMinimize } = controls;

    return (
        <div className={styles.windowBar}>
            <div className={styles.windowsContainer} data-tauri-drag-region>
                <div className={styles.playerStatusContainer} data-tauri-drag-region="deep">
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
                    <button
                        aria-label={t('common.minimize')}
                        className={styles.windowsButton}
                        onClick={handleMinimize}
                        type="button"
                    >
                        <RiSubtractLine size={19} />
                    </button>
                    <button
                        aria-label={t('common.maximize')}
                        className={styles.windowsButton}
                        onClick={handleMaximize}
                        type="button"
                    >
                        <RiCheckboxBlankLine size={13} />
                    </button>
                    <button
                        aria-label={t('common.close')}
                        className={clsx(styles.windowsButton, styles.exit)}
                        onClick={handleClose}
                        type="button"
                    >
                        <RiCloseLine size={19} />
                    </button>
                </div>
            </div>
        </div>
    );
};

import clsx from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RiCheckboxBlankLine, RiCloseLine, RiSubtractLine } from 'react-icons/ri';

import styles from '/@/renderer/features/window-controls/components/window-controls.module.css';
import { getDesktopBridge } from '/@/renderer/platform/runtime';

const getBrowser = () => getDesktopBridge()?.browser ?? null;

export const PlatformWindowControls = () => {
    const { t } = useTranslation();
    const [max, setMax] = useState(false);

    const handleMinimize = () => getBrowser()?.minimize();

    const handleMaximize = () => {
        if (max) {
            getBrowser()?.unmaximize();
        } else {
            getBrowser()?.maximize();
        }
        setMax(!max);
    };

    const handleClose = () => getBrowser()?.exit();

    return (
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
                className={clsx(styles.windowsButton, styles.exitButton)}
                onClick={handleClose}
                type="button"
            >
                <RiCloseLine size={19} />
            </button>
        </div>
    );
};

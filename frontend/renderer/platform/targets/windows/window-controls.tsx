import clsx from 'clsx';
import { useState } from 'react';
import { RiCheckboxBlankLine, RiCloseLine, RiSubtractLine } from 'react-icons/ri';

import styles from '/@/renderer/features/window-controls/components/window-controls.module.css';
import { getDesktopBridge } from '/@/renderer/platform/runtime';

const getBrowser = () => getDesktopBridge()?.browser ?? null;

export const PlatformWindowControls = () => {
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
            <div className={styles.windowsButton} onClick={handleMinimize} role="button">
                <RiSubtractLine size={19} />
            </div>
            <div className={styles.windowsButton} onClick={handleMaximize} role="button">
                <RiCheckboxBlankLine size={13} />
            </div>
            <div
                className={clsx(styles.windowsButton, styles.exitButton)}
                onClick={handleClose}
                role="button"
            >
                <RiCloseLine size={19} />
            </div>
        </div>
    );
};

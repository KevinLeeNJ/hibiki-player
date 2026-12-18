import clsx from 'clsx';
import { useState } from 'react';
import { RiCheckboxBlankLine, RiCloseLine, RiSubtractLine } from 'react-icons/ri';

import styles from './window-controls.module.css';

import { usesCustomWindowControls } from '/@/renderer/platform/platform-chrome';
import { getDesktopBridge } from '/@/renderer/platform/runtime';

const getBrowser = () => getDesktopBridge()?.browser ?? null;

export const WindowControls = () => {
    const [max, setMax] = useState(false);

    if (!usesCustomWindowControls()) {
        return null;
    }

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

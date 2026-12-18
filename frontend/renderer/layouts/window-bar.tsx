import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RiCheckboxBlankLine, RiCloseLine, RiSubtractLine } from 'react-icons/ri';

import appIcon from '../../../assets/icons/32x32.png';
import styles from './window-bar.module.css';

import { useRadioPlayer } from '/@/renderer/features/radio/hooks/use-radio-player';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    useAppStore,
    usePlayerData,
    usePlayerStatus,
    useWindowBarStyle,
    useWindowBarTrackinfo,
} from '/@/renderer/store';
import { Text } from '/@/shared/components/text/text';
import { APP_DISPLAY_NAME } from '/@/shared/constants/app-identity';
import { Platform, PlayerStatus } from '/@/shared/types/types';

const getLocalSettings = () => (isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null);
const getBrowser = () => (isDesktop() ? (getDesktopBridge()?.browser ?? null) : null);

interface WindowBarControlsProps {
    controls: {
        handleClose: () => void;
        handleMaximize: () => void;
        handleMinimize: () => void;
    };
    title: string;
}

const WindowsControls = ({ controls, title }: WindowBarControlsProps) => {
    const { handleClose, handleMaximize, handleMinimize } = controls;

    return (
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
    );
};

const MacOsControls = ({ title }: { title: string }) => {
    return (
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
    );
};

export const WindowBar = () => {
    const { t } = useTranslation();
    const windowBarStyle = useWindowBarStyle();
    const windowBarTrackinfo = useWindowBarTrackinfo();

    const playerStatus = usePlayerStatus();
    const privateMode = useAppStore((state) => state.privateMode);
    const handleMinimize = () => getBrowser()?.minimize();

    const { currentSong, index, queueLength } = usePlayerData();
    const { isPlaying: isRadioPlaying, metadata, stationName } = useRadioPlayer();
    const isRadioActive = Boolean(stationName || metadata);
    const [max, setMax] = useState(() => getLocalSettings()?.env.START_MAXIMIZED || false);

    useEffect(() => {
        const localSettings = getLocalSettings();
        if (!localSettings) return;
        let cancelled = false;
        void localSettings.get('maximized').then((value) => {
            if (!cancelled && typeof value === 'boolean') {
                setMax(value);
            }
        });
        return () => {
            cancelled = true;
        };
    }, []);

    const handleMaximize = useCallback(() => {
        if (max) {
            getBrowser()?.unmaximize();
        } else {
            getBrowser()?.maximize();
        }
        setMax(!max);
    }, [max]);

    const handleClose = useCallback(() => getBrowser()?.exit(), []);

    const title = useMemo(() => {
        const privateModeString = privateMode ? t('page.windowBar.privateMode') : '';

        if (!windowBarTrackinfo) {
            return `${APP_DISPLAY_NAME}${privateMode ? ` ${privateModeString}` : ''}`;
        }

        // Show radio information if radio is active
        if (isRadioActive) {
            const radioStatusString = !isRadioPlaying ? t('page.windowBar.paused') : '';
            const radioTitle = stationName;

            // Format metadata: show title, or combine artist and title if both available
            let radioMetadata = '';
            if (metadata) {
                if (metadata.title && metadata.artist) {
                    radioMetadata = ` — ${metadata.artist} — ${metadata.title}`;
                } else if (metadata.title) {
                    radioMetadata = ` — ${metadata.title}`;
                } else if (metadata.artist) {
                    radioMetadata = ` — ${metadata.artist}`;
                }
            }

            return `${radioStatusString}${radioTitle}${radioMetadata} — ${APP_DISPLAY_NAME}${privateMode ? ` ${privateModeString}` : ''}`;
        }

        // Show regular song information
        const statusString = playerStatus === PlayerStatus.PAUSED ? t('page.windowBar.paused') : '';
        const queueString = queueLength ? `(${index + 1} / ${queueLength}) ` : '';
        const title = `${
            queueLength
                ? `${statusString}${queueString}${currentSong?.name}${currentSong?.artistName ? ` — ${currentSong?.artistName} — ${APP_DISPLAY_NAME}` : ''}`
                : APP_DISPLAY_NAME
        }${privateMode ? ` ${privateModeString}` : ''}`;
        return title;
    }, [
        currentSong?.artistName,
        currentSong?.name,
        index,
        isRadioActive,
        isRadioPlaying,
        metadata,
        playerStatus,
        privateMode,
        queueLength,
        stationName,
        t,
        windowBarTrackinfo,
    ]);

    useEffect(() => {
        document.title = title;
    }, [title]);

    if (windowBarStyle !== Platform.WINDOWS && windowBarStyle !== Platform.MACOS) {
        return null;
    }

    return (
        <div className={styles.windowBar}>
            {windowBarStyle === Platform.WINDOWS && (
                <WindowsControls
                    controls={{ handleClose, handleMaximize, handleMinimize }}
                    title={title}
                />
            )}
            {windowBarStyle === Platform.MACOS && <MacOsControls title={title} />}
        </div>
    );
};

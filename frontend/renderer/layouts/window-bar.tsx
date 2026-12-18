import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PlatformWindowBar } from '/@/platform-target';
import { useRadioPlayer } from '/@/renderer/features/radio/hooks/use-radio-player';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    useAppStore,
    usePlayerData,
    usePlayerStatus,
    useWindowBarStyle,
    useWindowBarTrackinfo,
} from '/@/renderer/store';
import { APP_DISPLAY_NAME } from '/@/shared/constants/app-identity';
import { Platform, PlayerStatus } from '/@/shared/types/types';

const getLocalSettings = () => (isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null);
const getBrowser = () => (isDesktop() ? (getDesktopBridge()?.browser ?? null) : null);

export const WindowBar = () => {
    const { t } = useTranslation();
    const windowBarStyle = useWindowBarStyle();
    const windowBarTrackinfo = useWindowBarTrackinfo();

    const playerStatus = usePlayerStatus();
    const privateMode = useAppStore((state) => state.privateMode);
    const handleMinimize = useCallback(() => getBrowser()?.minimize(), []);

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
        return `${
            queueLength
                ? `${statusString}${queueString}${currentSong?.name}${currentSong?.artistName ? ` — ${currentSong?.artistName} — ${APP_DISPLAY_NAME}` : ''}`
                : APP_DISPLAY_NAME
        }${privateMode ? ` ${privateModeString}` : ''}`;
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
        <PlatformWindowBar
            controls={{ handleClose, handleMaximize, handleMinimize }}
            title={title}
        />
    );
};

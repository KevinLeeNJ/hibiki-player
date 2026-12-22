import React, { useCallback, useEffect } from 'react';

import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { usePlayerStatus, useSettingsStore, useWindowSettings } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { PlayerStatus } from '/@/shared/types/types';

const utils = isDesktop() ? (getDesktopBridge()?.utils ?? null) : null;

export const usePowerSaveBlocker = () => {
    const status = usePlayerStatus();
    const { preventSleepOnPlayback, preventSuspendOnPlayback } = useWindowSettings();

    const startPowerSaveBlocker = useCallback(async () => {
        if (!utils) return;

        try {
            await utils.startPowerSaveBlocker(preventSleepOnPlayback);
        } catch (error) {
            logger.error('Failed to start power save blocker:', error);
        }
    }, [preventSleepOnPlayback]);

    const stopPowerSaveBlocker = useCallback(async () => {
        if (!utils) return;

        try {
            await utils.stopPowerSaveBlocker();
        } catch (error) {
            logger.error('Failed to stop power save blocker:', error);
        }
    }, []);

    useEffect(() => {
        if (!preventSleepOnPlayback && !preventSuspendOnPlayback) return;

        if (status === PlayerStatus.PLAYING) {
            logger.info('Playback started - starting power save blocker');
            startPowerSaveBlocker();
        } else {
            logger.info('Playback stopped - stopping power save blocker');
            stopPowerSaveBlocker();
        }
    }, [
        status,
        preventSleepOnPlayback,
        startPowerSaveBlocker,
        stopPowerSaveBlocker,
        preventSuspendOnPlayback,
    ]);

    useEffect(() => {
        return () => {
            stopPowerSaveBlocker();
        };
    }, [stopPowerSaveBlocker]);
};

const PowerSaveBlockerHookInner = () => {
    usePowerSaveBlocker();
    return null;
};

export const PowerSaveBlockerHook = () => {
    const isElectronEnv = isDesktop();
    const preventSleepOnPlayback = useSettingsStore((state) => state.window.preventSleepOnPlayback);
    const preventSuspendOnPlayback = useSettingsStore(
        (state) => state.window.preventSuspendOnPlayback,
    );

    if (!isElectronEnv || (!preventSleepOnPlayback && !preventSuspendOnPlayback)) {
        return null;
    }

    return React.createElement(PowerSaveBlockerHookInner);
};

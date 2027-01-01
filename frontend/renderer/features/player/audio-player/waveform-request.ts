import { hasCompleteWaveform, publishLiveWaveform } from './waveform-cache';

import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { logger } from '/@/renderer/utils/logger';

const reads = new Map<string, Promise<boolean>>();

// Run alongside URL resolution. Storage delays must never hold up playback.
export async function requestWaveformPreview(key: string): Promise<boolean> {
    if (hasCompleteWaveform(key)) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 30);
    });
    try {
        return !(await Promise.race([restoreWaveform(key), timeout]));
    } finally {
        clearTimeout(timer);
    }
}

export function restoreWaveform(key: string): Promise<boolean> {
    if (hasCompleteWaveform(key)) return Promise.resolve(true);
    const pending = reads.get(key);
    if (pending) return pending;

    const bridge = getDesktopBridge()?.hostBridge?.waveform;
    if (!bridge) return Promise.resolve(false);
    const read = bridge
        .get(key)
        .then((cached) => {
            if (cached?.length === 256 && !hasCompleteWaveform(key)) {
                publishLiveWaveform(key, cached, true);
            }
            return hasCompleteWaveform(key);
        })
        .catch((error) => {
            logger.warn('Waveform cache read failed', { error });
            return false;
        })
        .finally(() => reads.delete(key));
    reads.set(key, read);
    return read;
}

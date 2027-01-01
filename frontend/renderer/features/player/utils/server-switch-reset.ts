import { useEffect, useRef } from 'react';

import { ensureServerWatermarkSynced } from '/@/renderer/features/cache/server-cache-service';
import { useCurrentServerId } from '/@/renderer/store/auth.store';
import { usePlayerStore } from '/@/renderer/store/player.store';
import { logger } from '/@/renderer/utils/logger';

const ONLINE_SERVER_ID = '__online__';

export function resetPlaybackForServerSwitch(): void {
    const state = usePlayerStore.getState();
    logger.debug('Resetting playback state for server switch');
    state.mediaStop({ reset: true });
    state.clearQueue();
}

export function shouldResetHydratedQueueForServer(serverId: string): boolean {
    const currentSong = usePlayerStore.getState().getCurrentSong();
    const songServerId = currentSong?._serverId;
    if (!songServerId || songServerId === ONLINE_SERVER_ID) {
        return false;
    }
    return songServerId !== serverId;
}

export function useServerSwitchPlaybackReset(): void {
    const currentServerId = useCurrentServerId() || null;
    const prevServerIdRef = useRef<null | string>(currentServerId);
    const checkedHydrationRef = useRef(false);

    useEffect(() => {
        if (!checkedHydrationRef.current) {
            checkedHydrationRef.current = true;
            if (currentServerId && shouldResetHydratedQueueForServer(currentServerId)) {
                resetPlaybackForServerSwitch();
            }
            if (currentServerId && currentServerId !== ONLINE_SERVER_ID) {
                void ensureServerWatermarkSynced(currentServerId);
            }
            prevServerIdRef.current = currentServerId;
            return;
        }

        const prevServerId = prevServerIdRef.current;
        prevServerIdRef.current = currentServerId;

        if (prevServerId !== null && currentServerId !== prevServerId) {
            resetPlaybackForServerSwitch();
        }
        if (currentServerId && currentServerId !== ONLINE_SERVER_ID) {
            void ensureServerWatermarkSynced(currentServerId);
        }
    }, [currentServerId]);
}

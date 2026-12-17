import debounce from 'lodash/debounce';
import { useEffect, useRef } from 'react';

import { getItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    subscribeCurrentTrack,
    subscribePlayerQueue,
    usePlayerStoreBase,
} from '/@/renderer/store/player.store';
import { useRemoteSettings } from '/@/renderer/store/settings.store';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';
import { RemoteQueueItem } from '/@/shared/types/remote-types';

const remoteQueueItemCache = new WeakMap<QueueSong, RemoteQueueItem>();

const toRemoteQueueItem = (song: QueueSong): RemoteQueueItem => {
    const cached = remoteQueueItemCache.get(song);
    if (cached) return cached;

    const mapped: RemoteQueueItem = {
        album: song.album,
        artistName: song.artistName,
        duration: song.duration,
        id: song.id,
        imageUrl:
            getItemImageUrl({
                id: song.id,
                imageUrl: song.imageUrl,
                itemType: LibraryItem.SONG,
                serverId: song._serverId,
                type: 'itemCard',
                useRemoteUrl: true,
            }) ?? null,
        name: song.name,
        uniqueId: song._uniqueId,
    };
    remoteQueueItemCache.set(song, mapped);
    return mapped;
};

/**
 * Pushes the current queue (cached + broadcast, not request/response — the
 * queue is live desktop-driven state, see remote-types.ts's ServerQueueState)
 * to the phone whenever it changes or the current track advances.
 *
 * When the desktop bridge exposes client presence (`getClientCount` +
 * `onClientsChanged`), full-queue serialization and IPC transfer are skipped
 * while zero remote clients are connected and flushed immediately when a
 * client connects.
 */
export const useRemoteQueuePush = () => {
    const isRemoteEnabled = useRemoteSettings().enabled;
    const currentUniqueIdRef = useRef<null | string>(null);

    useEffect(() => {
        const remote = isDesktop() ? (getDesktopBridge()?.remote ?? null) : null;
        if (!isRemoteEnabled || !remote) return;

        let cancelled = false;
        let queueDirty = true;
        const tracksClientPresence =
            typeof remote.getClientCount === 'function' &&
            typeof remote.onClientsChanged === 'function';
        let activeClients = tracksClientPresence ? 0 : 1;

        const flushQueue = () => {
            if (cancelled || activeClients <= 0) {
                return;
            }
            const currentUniqueId = currentUniqueIdRef.current;
            if (!queueDirty) {
                remote.updateQueue(currentUniqueId);
                return;
            }
            queueDirty = false;
            const { items } = usePlayerStoreBase.getState().getQueue();
            remote.updateQueue(currentUniqueId, items.map(toRemoteQueueItem));
        };

        // Queue reorders/bulk-adds can fire rapidly — debounce like
        // remote-container.tsx already does for rating changes.
        const pushQueue = debounce(flushQueue, 250);

        const updateActiveClients = (nextCount: number) => {
            if (cancelled) return;
            const normalized = Math.max(0, Number(nextCount) || 0);
            const wasEmpty = activeClients <= 0;
            activeClients = normalized;
            if (wasEmpty && activeClients > 0) {
                queueDirty = true;
                pushQueue.cancel();
                flushQueue();
            }
        };

        currentUniqueIdRef.current =
            usePlayerStoreBase.getState().getCurrentSong()?._uniqueId ?? null;

        let unsubClients: (() => void) | undefined;
        if (tracksClientPresence) {
            unsubClients = remote.onClientsChanged!(({ count }) => {
                updateActiveClients(count);
            });
            void remote.getClientCount!()
                .then((count) => updateActiveClients(count))
                .catch(() => {
                    // Preserve idle skip if backend query fails during startup
                });
        } else {
            pushQueue();
        }

        const unsubQueue = subscribePlayerQueue(() => {
            queueDirty = true;
            if (activeClients > 0) {
                pushQueue();
            }
        });
        const unsubCurrentTrack = subscribeCurrentTrack(({ song }) => {
            currentUniqueIdRef.current = song?._uniqueId ?? null;
            if (activeClients > 0) {
                pushQueue();
            }
        });

        return () => {
            cancelled = true;
            pushQueue.cancel();
            unsubClients?.();
            unsubQueue();
            unsubCurrentTrack();
        };
    }, [isRemoteEnabled]);
};

export const RemoteQueuePushHook = () => {
    useRemoteQueuePush();
    return null;
};

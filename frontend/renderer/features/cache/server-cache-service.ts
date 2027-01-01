import type { EntityMetadataRefInput, ServerCacheBridge } from '/@/shared/backend/streaming';

import { clearAudioFeatures } from '/@/renderer/features/player/audio-player/audio-features';
import { queryClient } from '/@/renderer/lib/react-query';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { getServerById } from '/@/renderer/store';
import { AlbumListSort, ServerType, SortOrder } from '/@/shared/types/domain-types';

const WATERMARK_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const TTL_WITH_LAST_SCAN_MS = 24 * 60 * 60 * 1000;
const TTL_WITHOUT_LAST_SCAN_MS = 10 * 60 * 1000;
const SERVER_LYRICS_POSITIVE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const SERVER_LYRICS_NEGATIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const lastWatermarkCheckAt = new Map<string, number>();
const serverSupportsLastScan = new Map<string, boolean>();
const inflightWatermarkSync = new Map<string, Promise<boolean>>();

type ApiProbeDeps = {
    getAlbumList: (args: {
        apiClientProps: { serverId: string };
        query: { limit: number; sortBy: AlbumListSort; sortOrder: SortOrder; startIndex: number };
    }) => Promise<
        | null
        | undefined
        | {
              items?: Array<{ createdAt?: null | string; id: string }>;
              totalRecordCount?: null | number;
          }
    >;
    getScanStatus: (args: {
        apiClientProps: { serverId: string };
    }) => Promise<
        | null
        | undefined
        | { count?: number; folderCount?: number; lastScan?: null | string; scanning?: boolean }
    >;
};

let probeDeps: ApiProbeDeps | null = null;

export async function ensureServerWatermarkSynced(
    serverId: string,
    force = false,
): Promise<boolean> {
    const bridge = getServerCacheBridge();
    if (!bridge || !probeDeps || !isRemoteServer(serverId)) {
        return false;
    }
    const now = Date.now();
    const lastCheck = lastWatermarkCheckAt.get(serverId) ?? 0;
    if (!force && now - lastCheck < WATERMARK_CHECK_INTERVAL_MS) {
        return false;
    }
    const existing = inflightWatermarkSync.get(serverId);
    if (existing) {
        return existing;
    }
    const deps = probeDeps;
    const task = (async () => {
        try {
            const probed = await fetchServerWatermark(serverId, deps);
            if (!probed || probed.scanning || !probed.watermark) {
                return false;
            }
            lastWatermarkCheckAt.set(serverId, Date.now());
            serverSupportsLastScan.set(serverId, probed.hasLastScan);
            const sync = await bridge.syncWatermark(serverId, probed.watermark);
            if (sync.changed) {
                await queryClient.invalidateQueries({
                    predicate: (query) =>
                        Array.isArray(query.queryKey) && query.queryKey[0] === serverId,
                });
            }
            return sync.changed;
        } catch {
            return false;
        } finally {
            inflightWatermarkSync.delete(serverId);
        }
    })();
    inflightWatermarkSync.set(serverId, task);
    return task;
}

export async function getCachedServerLyrics<T>(
    serverId: string,
    accountId: string,
    songId: string,
    mediaRevision: string,
): Promise<{ found: false } | { found: true; value: null | T }> {
    const bridge = getServerCacheBridge();
    if (!bridge || !isRemoteServer(serverId)) {
        return { found: false };
    }
    try {
        const entry = await bridge.getServerLyrics({
            accountId,
            mediaRevision,
            serverId,
            songId,
        });
        if (!entry) {
            return { found: false };
        }
        if (!entry.hasLyrics) {
            return { found: true, value: null };
        }
        return { found: true, value: JSON.parse(entry.payloadJson) as T };
    } catch {
        return { found: false };
    }
}

export function getDefaultServerEntityTtlMs(serverId: string): number {
    return serverSupportsLastScan.get(serverId) ? TTL_WITH_LAST_SCAN_MS : TTL_WITHOUT_LAST_SCAN_MS;
}

export async function invalidateServerCacheCategories(
    serverId: string,
    categories: string[],
    entityId?: string,
): Promise<void> {
    const bridge = getServerCacheBridge();
    if (!bridge || !isRemoteServer(serverId)) {
        return;
    }
    try {
        await bridge.invalidate(serverId, categories, entityId);
    } catch {
        // Best-effort cache invalidation.
    }
}

export function purgeDeletedServerData(
    server: { id: string; name?: string; type?: ServerType | string },
    onActiveServerMatch?: () => void,
): void {
    void clearAudioFeatures(server.id).catch(() => {});
    lastWatermarkCheckAt.delete(server.id);
    serverSupportsLastScan.delete(server.id);
    inflightWatermarkSync.delete(server.id);
    onActiveServerMatch?.();
    queryClient.removeQueries({
        predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === server.id,
    });
    const bridge = getDesktopBridge();
    if (bridge?.localSettings) {
        bridge.localSettings.passwordRemove(server.id);
        if (server.name) {
            bridge.localSettings.passwordRemove(server.name);
        }
    }
    const isLocal = server.type === ServerType.LOCAL;
    const serverCache = bridge?.hostBridge?.serverCache;
    if (serverCache?.purgeServer) {
        void serverCache.purgeServer(server.id, isLocal).catch(() => {});
    } else if (isLocal) {
        void bridge?.hostBridge?.localLibrary?.delete(server.id).catch(() => {});
    }
}

export async function putCachedServerLyrics<T>(
    serverId: string,
    accountId: string,
    songId: string,
    mediaRevision: string,
    value: null | T,
): Promise<void> {
    const bridge = getServerCacheBridge();
    if (!bridge || !isRemoteServer(serverId)) {
        return;
    }
    try {
        const hasLyrics = value !== null && value !== undefined;
        await bridge.putServerLyrics({
            accountId,
            hasLyrics,
            mediaRevision,
            payloadJson: hasLyrics ? JSON.stringify(value) : 'null',
            serverId,
            songId,
            ttlMs: hasLyrics ? SERVER_LYRICS_POSITIVE_TTL_MS : SERVER_LYRICS_NEGATIVE_TTL_MS,
        });
    } catch {
        // Best-effort cache write.
    }
}

export function reconcileServerEntities(serverId: string, refs: EntityMetadataRefInput[]): void {
    const bridge = getServerCacheBridge();
    if (!bridge?.reconcileEntities || !isRemoteServer(serverId) || refs.length === 0) {
        return;
    }
    void bridge.reconcileEntities(serverId, refs).catch(() => {});
}

export function registerServerCacheProbe(deps: ApiProbeDeps): void {
    probeDeps = deps;
}

export function resetServerCacheServiceForTests(): void {
    lastWatermarkCheckAt.clear();
    serverSupportsLastScan.clear();
    inflightWatermarkSync.clear();
}

export async function withServerEntityCache<T>(
    serverId: string,
    category: string,
    cacheKey: string,
    entityId: null | string | undefined,
    fetcher: () => Promise<T>,
    ttlMs?: number,
): Promise<T> {
    const bridge = getServerCacheBridge();
    if (!bridge || !isRemoteServer(serverId)) {
        return fetcher();
    }

    try {
        const hit = await bridge.get(serverId, cacheKey, false);
        if (hit && !hit.isStale) {
            return JSON.parse(hit.payloadJson) as T;
        }
    } catch {
        // Proceed to network fetch on cache read error or corrupt payload.
    }

    try {
        const fresh = await fetcher();
        const resolvedTtl = ttlMs ?? getDefaultServerEntityTtlMs(serverId);
        void bridge
            .put({
                cacheKey,
                category,
                entityId: entityId ?? null,
                payloadJson: JSON.stringify(fresh),
                serverId,
                ttlMs: resolvedTtl,
            })
            .catch(() => {});
        return fresh;
    } catch (error) {
        if (isOfflineOrNetworkError(error)) {
            try {
                const stale = await bridge.get(serverId, cacheKey, true);
                if (stale) {
                    return JSON.parse(stale.payloadJson) as T;
                }
            } catch {
                // Fall through and rethrow original error.
            }
        }
        throw error;
    }
}

async function fetchServerWatermark(
    serverId: string,
    deps: ApiProbeDeps,
): Promise<null | { hasLastScan: boolean; scanning: boolean; watermark: string }> {
    try {
        const status = await deps.getScanStatus({ apiClientProps: { serverId } });
        if (status?.scanning) {
            return { hasLastScan: Boolean(status.lastScan), scanning: true, watermark: '' };
        }
        if (status?.lastScan) {
            return {
                hasLastScan: true,
                scanning: false,
                watermark: `scan:${status.lastScan}:${status.count ?? ''}:${status.folderCount ?? ''}`,
            };
        }
        if (status && (status.count !== undefined || status.folderCount !== undefined)) {
            return {
                hasLastScan: false,
                scanning: false,
                watermark: `count:${status.count ?? ''}:${status.folderCount ?? ''}`,
            };
        }
    } catch {
        // Jellyfin non-admin users receive 403 on ScheduledTasks; fall back to newest album probe.
    }

    try {
        const latest = await deps.getAlbumList({
            apiClientProps: { serverId },
            query: {
                limit: 1,
                sortBy: AlbumListSort.RECENTLY_ADDED,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
        });
        const top = latest?.items?.[0];
        const total = latest?.totalRecordCount ?? '';
        const watermark = `album:${total}:${top?.id ?? ''}:${top?.createdAt ?? ''}`;
        return { hasLastScan: false, scanning: false, watermark };
    } catch {
        return null;
    }
}

function getServerCacheBridge(): ServerCacheBridge | undefined {
    return typeof window !== 'undefined' ? getDesktopBridge()?.hostBridge?.serverCache : undefined;
}

function isOfflineOrNetworkError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false;
    }
    const err = error as { code?: string; message?: string; response?: { status?: number } };
    if (err.code === 'ERR_NETWORK' || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
        return true;
    }
    const status = err.response?.status;
    if (
        typeof status === 'number' &&
        (status === 408 || status === 502 || status === 503 || status === 504)
    ) {
        return true;
    }
    return (
        typeof err.message === 'string' &&
        /network error|failed to fetch|timeout|econnrefused/i.test(err.message)
    );
}

function isRemoteServer(serverId: string): boolean {
    const server = getServerById(serverId);
    return Boolean(server && server.type !== ServerType.LOCAL);
}

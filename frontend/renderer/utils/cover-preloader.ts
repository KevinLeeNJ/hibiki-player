import z from 'zod';

import { getItemImageRequest } from '/@/renderer/components/item-image/item-image';
import { getEnabledEnrichmentPlatforms } from '/@/renderer/features/metadata-enrichment/metadata-enrichment-service';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { GeneralSettingsSchema, useSettingsStore } from '/@/renderer/store';
import { recordLoadedImage } from '/@/shared/components/image/image-cache-registry';
import { requiresAuthenticatedFetch } from '/@/shared/components/image/use-native-image';
import {
    hasActiveVisibleImageLoads,
    onVisibleImageLoadsIdle,
} from '/@/shared/components/image/visible-image-priority';
import { ImageRequest, LibraryItem } from '/@/shared/types/domain-types';

export interface PreloadCoverOptions {
    priority?: 'high' | 'low';
}

interface PreloadTask {
    assetKey?: string;
    cacheKey: string;
    priority: 'high' | 'low';
    size?: number;
    url: string;
}

const MAX_PRELOADED_KEYS = 1500;
const MAX_CONCURRENT_LOW_PRELOADS = 2;
const MAX_CONCURRENT_HIGH_PRELOADS = 6;

const preloadedKeys = new Set<string>();
const queuedKeys = new Set<string>();
const highQueue: PreloadTask[] = [];
const lowQueue: PreloadTask[] = [];
let activeCount = 0;
let idleSubscribed = false;

export function clearPreloadedImageUrls(): void {
    preloadedKeys.clear();
    queuedKeys.clear();
    highQueue.length = 0;
    lowQueue.length = 0;
    activeCount = 0;
}

export function preloadImageRequests(
    requests: Array<ImageRequest | null | undefined>,
    options?: PreloadCoverOptions,
): void {
    if (typeof window === 'undefined' || typeof window.Image === 'undefined') {
        return;
    }

    const priority = options?.priority ?? 'low';
    let enqueued = false;

    for (const request of requests) {
        if (!request?.url || requiresAuthenticatedFetch(request)) {
            continue;
        }
        const key = request.cacheKey || request.url;
        if (preloadedKeys.has(key) || queuedKeys.has(key)) {
            continue;
        }

        queuedKeys.add(key);
        const task: PreloadTask = {
            assetKey: request.assetKey,
            cacheKey: key,
            priority,
            size: request.size,
            url: request.url,
        };
        if (priority === 'high') {
            highQueue.push(task);
        } else {
            lowQueue.push(task);
        }
        enqueued = true;
    }

    if (enqueued) {
        pumpQueue();
    }
}

export function preloadImageUrls(
    urls: Array<null | string | undefined>,
    options?: PreloadCoverOptions,
): void {
    const requests = urls
        .filter((url): url is string => Boolean(url))
        .map((url) => ({ cacheKey: url, url }) satisfies ImageRequest);
    preloadImageRequests(requests, options);
}

export function preloadItemImages(
    items: Array<{
        _itemType?: LibraryItem;
        _serverId?: string;
        imageId?: null | string;
        imageUrl?: null | string;
        uploadedImage?: boolean | null | string;
    }>,
    itemType: LibraryItem,
    type: keyof z.infer<typeof GeneralSettingsSchema>['imageRes'] = 'itemCard',
    limit = 16,
    options?: PreloadCoverOptions,
): void {
    if (!items.length || typeof window === 'undefined') {
        return;
    }

    const requests: ImageRequest[] = [];
    const cachePriority = options?.priority === 'high' ? 'high' : 'low';
    const externalEnrichmentActive = isExternalMetadataEnrichmentActive();
    for (const item of items.slice(0, limit)) {
        const resolvedType = item._itemType || itemType;
        if (
            externalEnrichmentActive &&
            (resolvedType === LibraryItem.ALBUM_ARTIST || resolvedType === LibraryItem.ARTIST) &&
            !item.uploadedImage
        ) {
            continue;
        }
        const request = getItemImageRequest({
            id: item.imageId || undefined,
            imageUrl: item.imageUrl || undefined,
            itemType: resolvedType,
            preferLocalCache: true,
            priority: cachePriority,
            serverId: item._serverId,
            type,
        });
        if (request && !requiresAuthenticatedFetch(request)) {
            requests.push(request);
        }
    }

    preloadImageRequests(requests, options);
}

function ensureVisibleIdleSubscription(): void {
    if (idleSubscribed) return;
    idleSubscribed = true;
    onVisibleImageLoadsIdle(() => {
        if (lowQueue.length > 0) {
            pumpQueue();
        }
    });
}

function isExternalMetadataEnrichmentActive(): boolean {
    if (!getDesktopBridge()?.hostBridge?.metadata) {
        return false;
    }
    const general = useSettingsStore?.getState?.()?.general;
    return Boolean(general?.externalLinks && getEnabledEnrichmentPlatforms(general).length > 0);
}

function nextPendingTask(): PreloadTask | undefined {
    if (highQueue.length > 0 && activeCount < MAX_CONCURRENT_HIGH_PRELOADS) {
        return highQueue.shift();
    }
    if (lowQueue.length > 0) {
        if (hasActiveVisibleImageLoads()) {
            ensureVisibleIdleSubscription();
            return undefined;
        }
        if (activeCount < MAX_CONCURRENT_LOW_PRELOADS) {
            return lowQueue.shift();
        }
    }
    return undefined;
}

function pumpQueue(): void {
    if (typeof window === 'undefined' || typeof window.Image === 'undefined') {
        highQueue.length = 0;
        lowQueue.length = 0;
        queuedKeys.clear();
        return;
    }

    let task = nextPendingTask();
    while (task) {
        const currentTask = task;
        queuedKeys.delete(currentTask.cacheKey);
        recordPreloadedKey(currentTask.cacheKey);

        activeCount += 1;
        const img = new window.Image();
        let settled = false;

        const finish = (succeeded: boolean) => {
            if (settled) {
                return;
            }
            settled = true;
            if (succeeded) {
                recordLoadedImage({
                    assetKey: currentTask.assetKey,
                    cacheKey: currentTask.cacheKey,
                    size: currentTask.size,
                    url: currentTask.url,
                });
            }
            activeCount = Math.max(0, activeCount - 1);
            pumpQueue();
        };

        img.decoding = 'async';
        img.fetchPriority = currentTask.priority;
        img.onload = () => finish(true);
        img.onerror = () => finish(false);
        img.src = currentTask.url;

        if (typeof img.decode === 'function') {
            void img.decode().then(
                () => finish(true),
                () => finish(false),
            );
        }

        task = nextPendingTask();
    }
}

function recordPreloadedKey(key: string): void {
    if (preloadedKeys.has(key)) {
        preloadedKeys.delete(key);
    } else if (preloadedKeys.size >= MAX_PRELOADED_KEYS) {
        const oldest = preloadedKeys.values().next().value;
        if (oldest !== undefined) {
            preloadedKeys.delete(oldest);
        }
    }
    preloadedKeys.add(key);
}

import z from 'zod';

import { getItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { GeneralSettingsSchema } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';

const MAX_PRELOADED_URLS = 1500;
const MAX_CONCURRENT_PRELOADS = 6;

const preloadedUrls = new Set<string>();
const queuedUrls = new Set<string>();
const pendingQueue: string[] = [];
let activeCount = 0;

export function clearPreloadedImageUrls(): void {
    preloadedUrls.clear();
    queuedUrls.clear();
    pendingQueue.length = 0;
    activeCount = 0;
}

export function preloadImageUrls(urls: Array<null | string | undefined>): void {
    if (typeof window === 'undefined' || typeof window.Image === 'undefined') {
        return;
    }

    let enqueued = false;
    for (const url of urls) {
        if (!url || preloadedUrls.has(url) || queuedUrls.has(url)) {
            continue;
        }
        queuedUrls.add(url);
        pendingQueue.push(url);
        enqueued = true;
    }

    if (enqueued) {
        pumpQueue();
    }
}

export function preloadItemImages(
    items: Array<{ _serverId?: string; imageId?: null | string; imageUrl?: null | string }>,
    itemType: LibraryItem,
    type: keyof z.infer<typeof GeneralSettingsSchema>['imageRes'] = 'itemCard',
    limit = 16,
): void {
    if (!items.length || typeof window === 'undefined') {
        return;
    }

    const urls: string[] = [];
    for (const item of items.slice(0, limit)) {
        const url = getItemImageUrl({
            id: item.imageId || undefined,
            imageUrl: item.imageUrl || undefined,
            itemType,
            serverId: item._serverId,
            type,
        });
        if (url) {
            urls.push(url);
        }
    }

    preloadImageUrls(urls);
}

function pumpQueue(): void {
    if (typeof window === 'undefined' || typeof window.Image === 'undefined') {
        pendingQueue.length = 0;
        queuedUrls.clear();
        return;
    }

    while (activeCount < MAX_CONCURRENT_PRELOADS && pendingQueue.length > 0) {
        const url = pendingQueue.shift();
        if (!url) {
            continue;
        }
        queuedUrls.delete(url);
        recordPreloadedUrl(url);

        activeCount += 1;
        const img = new window.Image();
        let settled = false;
        const finish = () => {
            if (settled) {
                return;
            }
            settled = true;
            activeCount = Math.max(0, activeCount - 1);
            pumpQueue();
        };

        img.decoding = 'async';
        img.onload = finish;
        img.onerror = finish;
        img.src = url;

        if (typeof img.decode === 'function') {
            void img.decode().then(finish, finish);
        }
    }
}

function recordPreloadedUrl(url: string): void {
    if (preloadedUrls.has(url)) {
        preloadedUrls.delete(url);
    } else if (preloadedUrls.size >= MAX_PRELOADED_URLS) {
        const oldest = preloadedUrls.values().next().value;
        if (oldest !== undefined) {
            preloadedUrls.delete(oldest);
        }
    }
    preloadedUrls.add(url);
}

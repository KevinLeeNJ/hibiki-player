export interface LoadedImageRecord {
    assetKey?: string;
    cacheKey: string;
    size?: number;
    url: string;
}

interface LoadedVariant {
    cacheKey: string;
    size: number;
    url: string;
}

const MAX_LOADED_CACHE_KEYS = 4000;
const MAX_FAILED_CACHE_KEYS = 2000;
const FAILED_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_ASSET_ENTRIES = 2000;
const MAX_VARIANTS_PER_ASSET = 3;

const loadedCacheKeys = new Set<string>();
const failedCacheKeys = new Map<string, number>();
const loadedAssetVariants = new Map<string, LoadedVariant[]>();

export function clearLoadedImageCache(): void {
    loadedCacheKeys.clear();
    failedCacheKeys.clear();
    loadedAssetVariants.clear();
}

export function getBestLoadedFallbackUrl(
    assetKey?: string,
    targetSize?: number,
): string | undefined {
    if (!assetKey) {
        return undefined;
    }

    const variants = loadedAssetVariants.get(assetKey);
    if (!variants || variants.length === 0) {
        return undefined;
    }

    const resolvedTargetSize = normalizeSize(targetSize);
    for (let i = variants.length - 1; i >= 0; i -= 1) {
        if (variants[i].size !== resolvedTargetSize) {
            return variants[i].url;
        }
    }

    return undefined;
}

export function getReusableLoadedUrl(
    assetKey?: string,
    targetSize?: number,
): undefined | { cacheKey: string; size?: number; url: string } {
    if (!assetKey || targetSize === undefined || !Number.isFinite(targetSize) || targetSize <= 0) {
        return undefined;
    }

    const variants = loadedAssetVariants.get(assetKey);
    if (!variants || variants.length === 0) {
        return undefined;
    }

    const maxAcceptableSize = Math.max(targetSize * 2.5, 400);
    for (const variant of variants) {
        if (variant.size >= targetSize && variant.size <= maxAcceptableSize) {
            return {
                cacheKey: variant.cacheKey,
                size: Number.isFinite(variant.size) ? variant.size : undefined,
                url: variant.url,
            };
        }
    }

    return undefined;
}

export function isImageCacheKeyFailed(cacheKey?: string): boolean {
    if (!cacheKey) {
        return false;
    }
    const expiresAt = failedCacheKeys.get(cacheKey);
    if (expiresAt === undefined) {
        return false;
    }
    if (expiresAt <= Date.now()) {
        failedCacheKeys.delete(cacheKey);
        return false;
    }
    return true;
}

export function isImageCacheKeyLoaded(cacheKey?: string): boolean {
    if (!cacheKey) {
        return false;
    }
    return loadedCacheKeys.has(cacheKey);
}

export function recordFailedImage(cacheKey?: string): void {
    if (!cacheKey) {
        return;
    }
    const now = Date.now();
    if (failedCacheKeys.has(cacheKey)) {
        failedCacheKeys.delete(cacheKey);
    } else if (failedCacheKeys.size >= MAX_FAILED_CACHE_KEYS) {
        for (const [key, expiresAt] of failedCacheKeys) {
            if (expiresAt <= now) {
                failedCacheKeys.delete(key);
            }
        }
        if (failedCacheKeys.size >= MAX_FAILED_CACHE_KEYS) {
            const oldest = failedCacheKeys.keys().next().value;
            if (oldest !== undefined) {
                failedCacheKeys.delete(oldest);
            }
        }
    }
    failedCacheKeys.set(cacheKey, now + FAILED_CACHE_TTL_MS);
}

export function recordLoadedImage(entry: LoadedImageRecord): void {
    failedCacheKeys.delete(entry.cacheKey);
    if (entry.assetKey) {
        const assetPrefix = `${entry.assetKey}:`;
        for (const failedKey of failedCacheKeys.keys()) {
            if (failedKey === entry.assetKey || failedKey.startsWith(assetPrefix)) {
                failedCacheKeys.delete(failedKey);
            }
        }
    }
    recordCacheKey(entry.cacheKey);

    if (!entry.assetKey || !entry.url) {
        return;
    }

    const normalizedSize = normalizeSize(entry.size);
    const existing = loadedAssetVariants.get(entry.assetKey) ?? [];
    const updated = existing.filter((variant) => variant.size !== normalizedSize);
    updated.push({
        cacheKey: entry.cacheKey,
        size: normalizedSize,
        url: entry.url,
    });
    updated.sort((a, b) => a.size - b.size);

    while (updated.length > MAX_VARIANTS_PER_ASSET) {
        // Keep the smallest thumbnail (index 0) and highest-res variants.
        updated.splice(1, 1);
    }

    if (loadedAssetVariants.has(entry.assetKey)) {
        loadedAssetVariants.delete(entry.assetKey);
    } else if (loadedAssetVariants.size >= MAX_ASSET_ENTRIES) {
        const oldestAssetKey = loadedAssetVariants.keys().next().value;
        if (oldestAssetKey !== undefined) {
            loadedAssetVariants.delete(oldestAssetKey);
        }
    }

    loadedAssetVariants.set(entry.assetKey, updated);
}

function normalizeSize(size?: number): number {
    if (size === undefined || !Number.isFinite(size) || size <= 0) {
        return Number.POSITIVE_INFINITY;
    }
    return size;
}

function recordCacheKey(cacheKey: string): void {
    if (!cacheKey) {
        return;
    }

    if (loadedCacheKeys.has(cacheKey)) {
        loadedCacheKeys.delete(cacheKey);
    } else if (loadedCacheKeys.size >= MAX_LOADED_CACHE_KEYS) {
        const oldest = loadedCacheKeys.values().next().value;
        if (oldest !== undefined) {
            loadedCacheKeys.delete(oldest);
        }
    }

    loadedCacheKeys.add(cacheKey);
}

import type { ExternalLinkFlags } from '/@/renderer/features/shared/utils/external-link-urls';
import type {
    EnrichedMetadata,
    MetadataCachedGenresItem,
    MetadataEnrichRequest,
} from '/@/shared/backend/streaming';

import { enqueueEnrichment, type EnrichmentTaskOptions } from './enrichment-queue';

import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { buildLocalCoverCacheUrl, type CoverCachePriority } from '/@/shared/utils/cover-cache-url';

export async function fetchCachedSongGenres(
    items: MetadataCachedGenresItem[],
): Promise<string[][]> {
    if (items.length === 0) {
        return [];
    }
    const getCachedGenres = getDesktopBridge()?.hostBridge?.metadata?.getCachedGenres;
    if (!getCachedGenres) {
        return items.map(() => []);
    }
    const res = await getCachedGenres({ items });
    return Array.isArray(res?.items) ? res.items : items.map(() => []);
}

export async function fetchEnrichedMetadata(
    req: MetadataEnrichRequest,
    options?: EnrichmentTaskOptions,
): Promise<EnrichedMetadata | null> {
    const enrich = getDesktopBridge()?.hostBridge?.metadata?.enrich;
    if (
        !enrich ||
        req.enabledPlatforms.length === 0 ||
        !req.name.trim() ||
        options?.signal?.aborted
    ) {
        return null;
    }
    return enqueueEnrichment(() => enrich(req), options);
}

export function getEnabledEnrichmentPlatforms(links: ExternalLinkFlags): string[] {
    if (!links.externalLinks) {
        return [];
    }
    const out: string[] = [];
    if (links.netease) out.push('wy');
    if (links.qqMusic) out.push('tx');
    if (links.kugou) out.push('kg');
    if (links.kuwo) out.push('kw');
    if (links.migu) out.push('mg');
    if (links.musicBrainz) out.push('musicbrainz');
    if (links.lastFM) out.push('lastfm');
    return out;
}

export function normalizeTrackTitleKey(raw: string): string {
    return raw
        .normalize('NFKC')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]+/gu, '');
}

export function resizeEnrichedImageUrl(url: string, size?: number): string {
    if (!size || size <= 0) {
        return url;
    }
    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        if (host === 'music.126.net' || host.endsWith('.music.126.net')) {
            parsed.searchParams.set('param', `${size}y${size}`);
            return parsed.toString();
        }
        if (host === 'y.gtimg.cn') {
            const target = size <= 300 ? '300x300' : '500x500';
            parsed.pathname = parsed.pathname.replace(
                /T00([12])R\d+x\d+M000/,
                `T00$1R${target}M000`,
            );
            return parsed.toString();
        }
        return url;
    } catch {
        return url;
    }
}

export function shortUrlHash(raw: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < raw.length; i += 1) {
        hash ^= raw.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
}

export function wrapEnrichedImageUrl(
    url: null | string | undefined,
    cacheKey: string,
    priority: CoverCachePriority = 'normal',
    size?: number,
): string | undefined {
    if (!url) {
        return undefined;
    }
    const resizedUrl = resizeEnrichedImageUrl(url, size);
    const effectiveCacheKey = `${cacheKey}:${size ?? 'orig'}:${shortUrlHash(resizedUrl)}`;
    const bridge = getDesktopBridge();
    return buildLocalCoverCacheUrl(resizedUrl, effectiveCacheKey, bridge?.runtimeInfo, priority);
}

import type { DesktopHostKind } from '/@/shared/desktop-bridge/types';

export const COVER_PROTOCOL = 'hibiki-cover';
export const FONT_PROTOCOL = 'feishin';

export type CoverCachePriority = 'high' | 'low' | 'normal';

export interface CoverCacheUrlRuntime {
    host?: DesktopHostKind;
    isWindows?: boolean;
}

export function buildLocalFontUrl(customPath: string, runtime?: CoverCacheUrlRuntime): string {
    if (runtime?.host === 'tauri') {
        const encoded = encodeURIComponent(customPath);
        return runtime.isWindows
            ? `http://${FONT_PROTOCOL}.localhost/font?v=${encoded}`
            : `${FONT_PROTOCOL}://localhost/font?v=${encoded}`;
    }

    return `${FONT_PROTOCOL}:${customPath}`;
}

const JELLYFIN_IMAGE_PATH_RE = /\/Items\/[^/]+\/Images\//i;

export function buildLocalCoverCacheUrl(
    targetUrl: string,
    cacheKey: string,
    runtime?: CoverCacheUrlRuntime,
    priority?: CoverCachePriority,
): string {
    if (!isCoverArtUrl(targetUrl)) {
        return targetUrl;
    }

    const params = new URLSearchParams({
        k: cacheKey || targetUrl,
        u: targetUrl,
    });
    if (priority === 'high') {
        params.set('p', 'h');
    } else if (priority === 'low') {
        params.set('p', 'l');
    }
    return `${getLocalCoverCacheBaseUrl(runtime)}?${params.toString()}`;
}

export function buildLocalLibraryCoverUrl(coverId: string, runtime?: CoverCacheUrlRuntime): string {
    const encoded = encodeURIComponent(coverId);
    if (runtime?.host === 'tauri') {
        return runtime.isWindows
            ? `http://${COVER_PROTOCOL}.localhost/local/${encoded}`
            : `${COVER_PROTOCOL}://localhost/local/${encoded}`;
    }

    return `${COVER_PROTOCOL}://localhost/local/${encoded}`;
}

export function getLocalCoverCacheBaseUrl(runtime?: CoverCacheUrlRuntime): string {
    if (runtime?.host === 'tauri') {
        return runtime.isWindows
            ? `http://${COVER_PROTOCOL}.localhost/cache/`
            : `${COVER_PROTOCOL}://localhost/cache/`;
    }

    return `${COVER_PROTOCOL}://cache/`;
}

export function isCoverArtUrl(rawUrl: string): boolean {
    if (!rawUrl) {
        return false;
    }

    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return false;
        }

        const path = parsed.pathname;
        return (
            path.endsWith('/rest/getCoverArt') ||
            path.endsWith('/rest/getCoverArt.view') ||
            path.includes('/api/artwork') ||
            JELLYFIN_IMAGE_PATH_RE.test(path)
        );
    } catch {
        return false;
    }
}

export function parseLocalCoverCacheUrl(
    protocolUrl: string,
): null | { cacheKey: string; targetUrl: string } {
    if (!protocolUrl) {
        return null;
    }

    try {
        const parsed = new URL(protocolUrl);
        const isCustomScheme = parsed.protocol === `${COVER_PROTOCOL}:`;
        const isTauriLocalhost =
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            parsed.hostname === `${COVER_PROTOCOL}.localhost`;

        if (!isCustomScheme && !isTauriLocalhost) {
            return null;
        }

        const targetUrl = parsed.searchParams.get('u');
        if (!targetUrl || !isCoverArtUrl(targetUrl)) {
            return null;
        }

        const cacheKey = parsed.searchParams.get('k') || targetUrl;
        return { cacheKey, targetUrl };
    } catch {
        return null;
    }
}

import type { DesktopHostKind } from '/@/shared/desktop-bridge/types';

export const COVER_PROTOCOL = 'hibiki-cover';

export interface CoverCacheUrlRuntime {
    host?: DesktopHostKind;
    isWindows?: boolean;
}

const JELLYFIN_IMAGE_PATH_RE = /\/Items\/[^/]+\/Images\//i;

export function buildLocalCoverCacheUrl(
    targetUrl: string,
    cacheKey: string,
    runtime?: CoverCacheUrlRuntime,
): string {
    if (!isCoverArtUrl(targetUrl)) {
        return targetUrl;
    }

    const params = new URLSearchParams({
        k: cacheKey || targetUrl,
        u: targetUrl,
    });
    return `${getLocalCoverCacheBaseUrl(runtime)}?${params.toString()}`;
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

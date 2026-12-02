export const COVER_PROTOCOL = 'hibiki-cover';

const JELLYFIN_IMAGE_PATH_RE = /\/Items\/[^/]+\/Images\//i;

export function buildLocalCoverCacheUrl(targetUrl: string, cacheKey: string): string {
    if (!isCoverArtUrl(targetUrl)) {
        return targetUrl;
    }

    const params = new URLSearchParams({
        k: cacheKey || targetUrl,
        u: targetUrl,
    });
    return `${COVER_PROTOCOL}://cache/?${params.toString()}`;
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
        if (parsed.protocol !== `${COVER_PROTOCOL}:`) {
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

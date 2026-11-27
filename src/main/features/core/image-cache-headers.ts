export const COVER_ART_CACHE_CONTROL = 'public, max-age=604800, stale-while-revalidate=2592000';

const MIN_ACCEPTABLE_MAX_AGE_SECONDS = 86400;
const JELLYFIN_IMAGE_PATH_RE = /\/Items\/[^/]+\/Images\//i;
const MAX_AGE_RE = /(?:^|,)\s*max-age\s*=\s*(\d+)/i;

export function applyCoverArtCacheHeaders(
    details: { statusCode: number; url: string },
    responseHeaders: Record<string, string[]>,
): Record<string, string[]> {
    if (details.statusCode !== 200 || !isCoverArtUrl(details.url)) {
        return responseHeaders;
    }

    const contentTypeValues = getHeaderCaseInsensitive(responseHeaders, 'content-type');
    const isImage = contentTypeValues?.some((value) =>
        value.trim().toLowerCase().startsWith('image/'),
    );
    if (!isImage) {
        return responseHeaders;
    }

    const existingCacheControl = getHeaderCaseInsensitive(responseHeaders, 'cache-control');
    if (hasAcceptableCacheControl(existingCacheControl)) {
        return responseHeaders;
    }

    const nextHeaders: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(responseHeaders)) {
        const lower = key.toLowerCase();
        if (lower === 'cache-control' || lower === 'pragma' || lower === 'expires') {
            continue;
        }
        nextHeaders[key] = value;
    }

    nextHeaders['Cache-Control'] = [COVER_ART_CACHE_CONTROL];
    return nextHeaders;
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

function getHeaderCaseInsensitive(
    headers: Record<string, string[]>,
    targetName: string,
): string[] | undefined {
    const lowerTarget = targetName.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === lowerTarget) {
            return value;
        }
    }
    return undefined;
}

function hasAcceptableCacheControl(values: string[] | undefined): boolean {
    if (!values || values.length === 0) {
        return false;
    }

    const joined = values.join(', ').toLowerCase();
    if (
        joined.includes('no-cache') ||
        joined.includes('no-store') ||
        joined.includes('must-revalidate')
    ) {
        return false;
    }

    const match = MAX_AGE_RE.exec(joined);
    if (!match) {
        return false;
    }

    const maxAge = Number(match[1]);
    return Number.isFinite(maxAge) && maxAge >= MIN_ACCEPTABLE_MAX_AGE_SECONDS;
}

import { isCoverArtUrl } from '/@/shared/utils/cover-cache-url';

export { isCoverArtUrl };

export const COVER_ART_CACHE_CONTROL = 'public, max-age=604800, stale-while-revalidate=2592000';

const MIN_ACCEPTABLE_MAX_AGE_SECONDS = 86400;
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
    const existingVary = getHeaderCaseInsensitive(responseHeaders, 'vary');
    const shouldStripVary = hasCacheBustingVary(existingVary);
    if (hasAcceptableCacheControl(existingCacheControl) && !shouldStripVary) {
        return responseHeaders;
    }

    const nextHeaders: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(responseHeaders)) {
        const lower = key.toLowerCase();
        if (lower === 'cache-control' || lower === 'pragma' || lower === 'expires') {
            continue;
        }
        if (lower === 'vary' && shouldStripVary) {
            continue;
        }
        nextHeaders[key] = value;
    }

    if (!hasAcceptableCacheControl(existingCacheControl)) {
        nextHeaders['Cache-Control'] = [COVER_ART_CACHE_CONTROL];
    } else {
        nextHeaders['Cache-Control'] = existingCacheControl!;
    }
    return nextHeaders;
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

function hasCacheBustingVary(values: string[] | undefined): boolean {
    if (!values || values.length === 0) {
        return false;
    }

    return values.some((entry) =>
        entry
            .split(',')
            .map((token) => token.trim().toLowerCase())
            .some((token) => token === '*' || token === 'authorization'),
    );
}

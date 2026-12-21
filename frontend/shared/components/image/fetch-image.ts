import { ImageRequest } from '/@/shared/types/domain-types';

export type AuthenticatedImageFetcher = (
    request: ImageRequest,
    signal: AbortSignal,
) => Promise<Blob | null>;

let authenticatedImageFetcher: AuthenticatedImageFetcher | null = null;

export async function fetchImageBlob(
    request: ImageRequest,
    signal: AbortSignal,
    priority?: RequestPriority,
): Promise<Blob> {
    if (authenticatedImageFetcher && request.headers && Object.keys(request.headers).length > 0) {
        const cached = await authenticatedImageFetcher(request, signal);
        if (cached) {
            return cached;
        }
    }
    const response = await fetch(request.url, {
        credentials: request.credentials,
        headers: request.headers,
        priority,
        signal,
    });
    if (!response.ok) throw new Error(`Failed to load image: ${response.status}`);
    return response.blob();
}

export function setAuthenticatedImageFetcher(fetcher: AuthenticatedImageFetcher | null): void {
    authenticatedImageFetcher = fetcher;
}

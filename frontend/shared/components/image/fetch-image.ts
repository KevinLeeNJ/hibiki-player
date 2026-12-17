import { ImageRequest } from '/@/shared/types/domain-types';

export async function fetchImageBlob(
    request: ImageRequest,
    signal: AbortSignal,
    priority?: RequestPriority,
): Promise<Blob> {
    const response = await fetch(request.url, {
        credentials: request.credentials,
        headers: request.headers,
        priority,
        signal,
    });
    if (!response.ok) throw new Error(`Failed to load image: ${response.status}`);
    return response.blob();
}

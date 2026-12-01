import { useEffect, useMemo, useRef, useState } from 'react';

import { fetchImageBlob } from './fetch-image';

import { ImageRequest } from '/@/shared/types/domain-types';

type FetchPriority = 'auto' | 'high' | 'low';

interface NativeImageState {
    displaySrc?: string;
    status: 'error' | 'idle' | 'loaded' | 'loading';
}

interface UseNativeImageArgs {
    enabled: boolean;
    fetchPriority?: FetchPriority;
    onFetchError?: () => void;
    request?: ImageRequest | null;
}

const MAX_CACHED_IMAGE_BLOBS = 200;
const MAX_CACHED_IMAGE_BYTES = 24 * 1024 * 1024;
const cachedImageBlobs = new Map<string, Blob>();
const inFlightImageFetches = new Map<string, Promise<Blob>>();
let totalCachedBytes = 0;

export function clearCachedImageBlobs(): void {
    cachedImageBlobs.clear();
    totalCachedBytes = 0;
}

export function useNativeImage({
    enabled,
    fetchPriority,
    onFetchError,
    request,
}: UseNativeImageArgs) {
    const requestRef = useRef(request);
    requestRef.current = request;
    const loadedRequestSignatureRef = useRef<null | string>(null);
    const objectUrlRef = useRef<null | string>(null);
    const onFetchErrorRef = useRef(onFetchError);
    const [state, setState] = useState<NativeImageState>({ status: 'idle' });

    const needsFetch = requiresAuthenticatedFetch(request);
    const hasRequest = Boolean(request);
    const cacheKey = request?.cacheKey;
    const credentials = request?.credentials;
    const headers = request?.headers;
    const url = request?.url;
    const requestSignature = useMemo(() => {
        if (!hasRequest) {
            return null;
        }

        return JSON.stringify({
            cacheKey,
            credentials,
            headers,
            url,
        });
    }, [cacheKey, credentials, hasRequest, headers, url]);

    onFetchErrorRef.current = onFetchError;

    const directDisplaySrc = !needsFetch && enabled && url ? url : undefined;

    useEffect(() => {
        const currentRequest = requestRef.current;

        const revokeObjectUrl = () => {
            if (!objectUrlRef.current) {
                return;
            }

            URL.revokeObjectURL(objectUrlRef.current);
            objectUrlRef.current = null;
            loadedRequestSignatureRef.current = null;
        };

        if (!currentRequest || !requestSignature) {
            revokeObjectUrl();
            setState({ status: 'idle' });
            return;
        }

        // Plain URLs (Subsonic/Navidrome) go straight to <img> so Chromium shares its HTTP and
        // decoded-bitmap cache across virtualized rows without per-row Blob allocations.
        if (!needsFetch) {
            revokeObjectUrl();
            setState({ status: 'idle' });
            return;
        }

        if (!enabled) {
            setState((currentState) =>
                currentState.displaySrc
                    ? { ...currentState, status: 'loaded' }
                    : { status: 'idle' },
            );
            return;
        }

        if (loadedRequestSignatureRef.current === requestSignature && objectUrlRef.current) {
            setState({ displaySrc: objectUrlRef.current, status: 'loaded' });
            return;
        }

        let cancelled = false;
        revokeObjectUrl();
        setState({ status: 'loading' });

        void (async () => {
            try {
                const blob = await fetchImageBlobDeduplicated(
                    requestSignature,
                    currentRequest,
                    fetchPriority,
                );

                if (cancelled) {
                    return;
                }

                const objectUrl = URL.createObjectURL(blob);
                objectUrlRef.current = objectUrl;
                loadedRequestSignatureRef.current = requestSignature;
                setState({ displaySrc: objectUrl, status: 'loaded' });
            } catch {
                if (cancelled) {
                    return;
                }

                revokeObjectUrl();
                setState({ status: 'error' });
                onFetchErrorRef.current?.();
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [enabled, fetchPriority, needsFetch, requestSignature]);

    useEffect(() => {
        return () => {
            if (objectUrlRef.current) {
                URL.revokeObjectURL(objectUrlRef.current);
                objectUrlRef.current = null;
            }
        };
    }, []);

    if (!needsFetch) {
        return {
            displaySrc: directDisplaySrc,
            isError: false,
            isLoaded: Boolean(directDisplaySrc),
            isLoading: false,
        };
    }

    return {
        displaySrc: state.displaySrc,
        isError: state.status === 'error',
        isLoaded: state.status === 'loaded',
        isLoading: state.status === 'loading',
    };
}

function fetchImageBlobDeduplicated(
    signature: string,
    request: ImageRequest,
    fetchPriority?: FetchPriority,
): Promise<Blob> {
    const cached = getCachedImageBlob(signature);
    if (cached) {
        return Promise.resolve(cached);
    }

    const existing = inFlightImageFetches.get(signature);
    if (existing) {
        return existing;
    }

    const controller = new AbortController();
    const promise = fetchImageBlob(request, controller.signal, fetchPriority)
        .then((blob) => {
            setCachedImageBlob(signature, blob);
            return blob;
        })
        .finally(() => {
            if (inFlightImageFetches.get(signature) === promise) {
                inFlightImageFetches.delete(signature);
            }
        });
    inFlightImageFetches.set(signature, promise);
    return promise;
}

function getCachedImageBlob(signature: string): Blob | undefined {
    const cached = cachedImageBlobs.get(signature);
    if (!cached) {
        return undefined;
    }

    cachedImageBlobs.delete(signature);
    cachedImageBlobs.set(signature, cached);
    return cached;
}

function requiresAuthenticatedFetch(request?: ImageRequest | null): boolean {
    if (!request) {
        return false;
    }

    const hasHeaders = Boolean(request.headers && Object.keys(request.headers).length > 0);
    return hasHeaders || Boolean(request.credentials);
}

function setCachedImageBlob(signature: string, blob: Blob): void {
    const existing = cachedImageBlobs.get(signature);
    if (existing) {
        totalCachedBytes = Math.max(0, totalCachedBytes - existing.size);
        cachedImageBlobs.delete(signature);
    }
    const blobBytes = blob.size || 0;
    if (blobBytes > MAX_CACHED_IMAGE_BYTES) {
        return;
    }
    while (
        cachedImageBlobs.size > 0 &&
        (cachedImageBlobs.size >= MAX_CACHED_IMAGE_BLOBS ||
            totalCachedBytes + blobBytes > MAX_CACHED_IMAGE_BYTES)
    ) {
        const oldest = cachedImageBlobs.entries().next().value;
        if (!oldest) break;
        const [oldestKey, oldestBlob] = oldest;
        cachedImageBlobs.delete(oldestKey);
        totalCachedBytes = Math.max(0, totalCachedBytes - (oldestBlob.size || 0));
    }
    cachedImageBlobs.set(signature, blob);
    totalCachedBytes += blobBytes;
}

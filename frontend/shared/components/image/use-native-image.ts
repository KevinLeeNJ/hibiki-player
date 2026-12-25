import { useEffect, useMemo, useRef, useState } from 'react';

import { fetchImageBlob } from './fetch-image';

import { ImageRequest } from '/@/shared/types/domain-types';

interface CachedObjectUrlEntry {
    bytes: number;
    cached: boolean;
    objectUrl: string;
}

type FetchPriority = 'auto' | 'high' | 'low';

interface InFlightFetchEntry {
    abortController: AbortController;
    promise: Promise<CachedObjectUrlEntry>;
    subscribers: number;
}

interface NativeImageState {
    displaySrc?: string;
    signature?: string;
    status: 'error' | 'idle' | 'loaded' | 'loading';
}

interface UseNativeImageArgs {
    enabled: boolean;
    fetchPriority?: FetchPriority;
    onFetchError?: () => void;
    request?: ImageRequest | null;
}

export const MAX_CACHED_IMAGE_BYTES = 48 * 1024 * 1024;
const MAX_CACHED_IMAGE_ENTRIES = 500;
const cachedImageEntries = new Map<string, CachedObjectUrlEntry>();
const inFlightImageFetches = new Map<string, InFlightFetchEntry>();
let totalCachedBytes = 0;

export function clearCachedImageBlobs(): void {
    for (const entry of cachedImageEntries.values()) {
        revokeObjectUrlSafe(entry.objectUrl);
    }
    cachedImageEntries.clear();
    totalCachedBytes = 0;
}

export function requiresAuthenticatedFetch(request?: ImageRequest | null): boolean {
    if (!request) {
        return false;
    }

    const hasHeaders = Boolean(request.headers && Object.keys(request.headers).length > 0);
    return hasHeaders || Boolean(request.credentials);
}

export function useNativeImage({
    enabled,
    fetchPriority,
    onFetchError,
    request,
}: UseNativeImageArgs) {
    const requestRef = useRef(request);
    requestRef.current = request;
    const onFetchErrorRef = useRef(onFetchError);
    onFetchErrorRef.current = onFetchError;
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

    const directDisplaySrc = !needsFetch && enabled && url ? url : undefined;
    const cachedSyncEntry =
        needsFetch && enabled && requestSignature
            ? cachedImageEntries.get(requestSignature)
            : undefined;

    useEffect(() => {
        const currentRequest = requestRef.current;

        if (!currentRequest || !requestSignature || !needsFetch) {
            setState({ status: 'idle' });
            return;
        }

        if (!enabled) {
            setState((currentState) =>
                currentState.displaySrc && currentState.signature === requestSignature
                    ? { ...currentState, status: 'loaded' }
                    : { status: 'idle' },
            );
            return;
        }

        const cached = touchCachedImageEntry(requestSignature);
        if (cached) {
            setState({
                displaySrc: cached.objectUrl,
                signature: requestSignature,
                status: 'loaded',
            });
            return;
        }

        let cancelled = false;
        let transientObjectUrl: null | string = null;
        setState({ signature: requestSignature, status: 'loading' });

        const { promise, release } = acquireImageFetch(
            requestSignature,
            currentRequest,
            fetchPriority,
        );

        void promise
            .then((entry) => {
                if (cancelled) {
                    if (!entry.cached) {
                        revokeObjectUrlSafe(entry.objectUrl);
                    }
                    return;
                }
                if (!entry.cached) {
                    transientObjectUrl = entry.objectUrl;
                }
                setState({
                    displaySrc: entry.objectUrl,
                    signature: requestSignature,
                    status: 'loaded',
                });
            })
            .catch(() => {
                if (cancelled) {
                    return;
                }
                setState({ signature: requestSignature, status: 'error' });
                onFetchErrorRef.current?.();
            });

        return () => {
            cancelled = true;
            release();
            if (transientObjectUrl) {
                revokeObjectUrlSafe(transientObjectUrl);
                transientObjectUrl = null;
            }
        };
    }, [enabled, fetchPriority, needsFetch, requestSignature]);

    if (!needsFetch) {
        return {
            displaySrc: directDisplaySrc,
            isError: false,
            isLoaded: Boolean(directDisplaySrc),
            isLoading: false,
        };
    }

    if (cachedSyncEntry) {
        return {
            displaySrc: cachedSyncEntry.objectUrl,
            isError: false,
            isLoaded: true,
            isLoading: false,
        };
    }

    const matchesCurrent = state.signature === requestSignature;
    return {
        displaySrc: matchesCurrent ? state.displaySrc : undefined,
        isError: matchesCurrent && state.status === 'error',
        isLoaded: matchesCurrent && state.status === 'loaded',
        isLoading: matchesCurrent && state.status === 'loading',
    };
}

function acquireImageFetch(
    signature: string,
    request: ImageRequest,
    fetchPriority?: FetchPriority,
): { promise: Promise<CachedObjectUrlEntry>; release: () => void } {
    let inFlight = inFlightImageFetches.get(signature);
    if (!inFlight) {
        const abortController = new AbortController();
        const promise = fetchImageBlob(request, abortController.signal, fetchPriority)
            .then((blob) => {
                const objectUrl = URL.createObjectURL(blob);
                const entry: CachedObjectUrlEntry = {
                    bytes: blob.size || 0,
                    cached: (blob.size || 0) <= MAX_CACHED_IMAGE_BYTES,
                    objectUrl,
                };
                setCachedImageEntry(signature, entry);
                return entry;
            })
            .finally(() => {
                if (inFlightImageFetches.get(signature) === inFlight) {
                    inFlightImageFetches.delete(signature);
                }
            });

        inFlight = {
            abortController,
            promise,
            subscribers: 0,
        };
        inFlightImageFetches.set(signature, inFlight);
    }

    inFlight.subscribers += 1;
    let released = false;
    const tracked = inFlight;

    return {
        promise: tracked.promise,
        release: () => {
            if (released) {
                return;
            }
            released = true;
            tracked.subscribers = Math.max(0, tracked.subscribers - 1);
            if (tracked.subscribers === 0 && inFlightImageFetches.get(signature) === tracked) {
                inFlightImageFetches.delete(signature);
                tracked.abortController.abort();
            }
        },
    };
}

function revokeObjectUrlSafe(objectUrl: string): void {
    if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
    }
}

function setCachedImageEntry(signature: string, entry: CachedObjectUrlEntry): void {
    const existing = cachedImageEntries.get(signature);
    if (existing) {
        totalCachedBytes = Math.max(0, totalCachedBytes - existing.bytes);
        revokeObjectUrlSafe(existing.objectUrl);
        cachedImageEntries.delete(signature);
    }

    if (entry.bytes > MAX_CACHED_IMAGE_BYTES) {
        return;
    }

    while (
        cachedImageEntries.size > 0 &&
        (cachedImageEntries.size >= MAX_CACHED_IMAGE_ENTRIES ||
            totalCachedBytes + entry.bytes > MAX_CACHED_IMAGE_BYTES)
    ) {
        const oldest = cachedImageEntries.entries().next().value;
        if (!oldest) break;
        const [oldestKey, oldestEntry] = oldest;
        cachedImageEntries.delete(oldestKey);
        totalCachedBytes = Math.max(0, totalCachedBytes - oldestEntry.bytes);
        revokeObjectUrlSafe(oldestEntry.objectUrl);
    }

    cachedImageEntries.set(signature, entry);
    totalCachedBytes += entry.bytes;
}

function touchCachedImageEntry(signature: string): CachedObjectUrlEntry | undefined {
    const cached = cachedImageEntries.get(signature);
    if (!cached) {
        return undefined;
    }

    cachedImageEntries.delete(signature);
    cachedImageEntries.set(signature, cached);
    return cached;
}

// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => ({
    fetchImageBlob: vi.fn(),
}));

vi.mock('/@/shared/components/image/fetch-image', () => ({
    fetchImageBlob: fetchMock.fetchImageBlob,
}));

import { clearCachedImageBlobs, useNativeImage } from '/@/shared/components/image/use-native-image';

describe('useNativeImage', () => {
    afterEach(() => {
        vi.clearAllMocks();
        clearCachedImageBlobs();
    });

    it('returns plain unauthenticated URLs synchronously on first render without fetch', () => {
        const { result } = renderHook(() =>
            useNativeImage({
                enabled: true,
                request: {
                    cacheKey: 'subsonic-1',
                    url: 'https://music.example/rest/getCoverArt.view?id=1',
                },
            }),
        );

        expect(fetchMock.fetchImageBlob).not.toHaveBeenCalled();
        expect(result.current.displaySrc).toBe('https://music.example/rest/getCoverArt.view?id=1');
        expect(result.current.isLoaded).toBe(true);
        expect(result.current.isLoading).toBe(false);
    });

    it('returns shared cached ObjectURL synchronously on remount and revokes on clear', async () => {
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        let nextObjectId = 0;
        URL.createObjectURL = vi.fn(() => `blob:mock-cover-${++nextObjectId}`);
        URL.revokeObjectURL = vi.fn();

        fetchMock.fetchImageBlob.mockResolvedValue(new Blob(['img'], { type: 'image/png' }));

        const request = {
            cacheKey: 'jf-cached-1',
            headers: { Authorization: 'Token="abc"' },
            url: 'https://jf.example/Items/1/Images/Primary',
        };

        const first = renderHook(() => useNativeImage({ enabled: true, request }));
        await waitFor(() => {
            expect(first.result.current.displaySrc).toBe('blob:mock-cover-1');
        });
        expect(fetchMock.fetchImageBlob).toHaveBeenCalledTimes(1);

        // ObjectURL stays alive in LRU cache across virtualized row unmount
        first.unmount();
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();

        // Remount gets cached ObjectURL synchronously on first render without re-fetching
        const second = renderHook(() => useNativeImage({ enabled: true, request }));
        expect(second.result.current.displaySrc).toBe('blob:mock-cover-1');
        expect(second.result.current.isLoaded).toBe(true);
        expect(fetchMock.fetchImageBlob).toHaveBeenCalledTimes(1);

        second.unmount();
        clearCachedImageBlobs();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-cover-1');

        URL.createObjectURL = originalCreate;
        URL.revokeObjectURL = originalRevoke;
    });

    it('deduplicates concurrent header-authenticated fetches and aborts when all subscribers unmount', async () => {
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        URL.createObjectURL = vi.fn(() => 'blob:mock-cover');
        URL.revokeObjectURL = vi.fn();

        let capturedSignal!: AbortSignal;
        let resolveBlob!: (b: Blob) => void;
        fetchMock.fetchImageBlob.mockImplementation(
            (_req: unknown, signal: AbortSignal) =>
                new Promise<Blob>((resolve) => {
                    capturedSignal = signal;
                    resolveBlob = resolve;
                }),
        );

        const requestA = {
            cacheKey: 'jf-1',
            headers: { Authorization: 'Token="abc"' },
            url: 'https://jf.example/Items/1/Images/Primary',
        };
        const requestB = { ...requestA, headers: { Authorization: 'Token="abc"' } };

        const hook1 = renderHook(() => useNativeImage({ enabled: true, request: requestA }));
        const hook2 = renderHook(() => useNativeImage({ enabled: true, request: requestB }));

        expect(fetchMock.fetchImageBlob).toHaveBeenCalledTimes(1);

        // Unmounting one subscriber must NOT abort while the second is active
        hook1.unmount();
        expect(capturedSignal.aborted).toBe(false);

        // Unmounting the last subscriber aborts the in-flight request
        hook2.unmount();
        expect(capturedSignal.aborted).toBe(true);

        // Verify resolved fetch still works cleanly when a subscriber stays mounted
        const hook3 = renderHook(() => useNativeImage({ enabled: true, request: requestA }));
        resolveBlob(new Blob(['img'], { type: 'image/png' }));
        await waitFor(() => {
            expect(hook3.result.current.displaySrc).toBe('blob:mock-cover');
        });
        hook3.unmount();

        URL.createObjectURL = originalCreate;
        URL.revokeObjectURL = originalRevoke;
    });

    it('evicts oldest cached blobs when exceeding the 48 MB byte budget', async () => {
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        let nextObjectId = 0;
        URL.createObjectURL = vi.fn(() => `blob:mock-budget-${++nextObjectId}`);
        URL.revokeObjectURL = vi.fn();

        const makeBigBlob = () => ({ size: 20 * 1024 * 1024 }) as Blob;
        fetchMock.fetchImageBlob.mockImplementation(async () => makeBigBlob());

        const r1 = { cacheKey: 'b1', headers: { Authorization: 'Bearer 1' }, url: 'https://a/1' };
        const r2 = { cacheKey: 'b2', headers: { Authorization: 'Bearer 1' }, url: 'https://a/2' };
        const r3 = { cacheKey: 'b3', headers: { Authorization: 'Bearer 1' }, url: 'https://a/3' };

        const h1 = renderHook(() => useNativeImage({ enabled: true, request: r1 }));
        await waitFor(() => expect(h1.result.current.isLoaded).toBe(true));
        const h2 = renderHook(() => useNativeImage({ enabled: true, request: r2 }));
        await waitFor(() => expect(h2.result.current.isLoaded).toBe(true));
        const h3 = renderHook(() => useNativeImage({ enabled: true, request: r3 }));
        await waitFor(() => expect(h3.result.current.isLoaded).toBe(true));

        // 60 MB > 48 MB budget -> b1 must have been evicted, revoked, and re-fetched when requested again
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-budget-1');
        const countBefore = fetchMock.fetchImageBlob.mock.calls.length;
        const h1Again = renderHook(() => useNativeImage({ enabled: true, request: r1 }));
        await waitFor(() => expect(h1Again.result.current.isLoaded).toBe(true));
        expect(fetchMock.fetchImageBlob.mock.calls.length).toBe(countBefore + 1);

        h1.unmount();
        h2.unmount();
        h3.unmount();
        h1Again.unmount();
        URL.createObjectURL = originalCreate;
        URL.revokeObjectURL = originalRevoke;
    });
});

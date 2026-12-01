// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => ({
    fetchImageBlob: vi.fn(),
}));

vi.mock('./fetch-image', () => ({
    fetchImageBlob: fetchMock.fetchImageBlob,
}));

import { clearCachedImageBlobs, useNativeImage } from './use-native-image';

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

    it('reuses cached Blob across unmount/remount for authenticated requests without refetching', async () => {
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

        first.unmount();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-cover-1');

        const second = renderHook(() => useNativeImage({ enabled: true, request }));
        await waitFor(() => {
            expect(second.result.current.displaySrc).toBe('blob:mock-cover-2');
        });
        expect(fetchMock.fetchImageBlob).toHaveBeenCalledTimes(1);

        second.unmount();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-cover-2');

        URL.createObjectURL = originalCreate;
        URL.revokeObjectURL = originalRevoke;
    });

    it('deduplicates concurrent header-authenticated image fetches by request signature', async () => {
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        URL.createObjectURL = vi.fn(() => 'blob:mock-cover');
        URL.revokeObjectURL = vi.fn();

        let resolveBlob!: (b: Blob) => void;
        fetchMock.fetchImageBlob.mockImplementation(
            () =>
                new Promise<Blob>((resolve) => {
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
        resolveBlob(new Blob(['img'], { type: 'image/png' }));

        await waitFor(() => {
            expect(hook1.result.current.displaySrc).toBe('blob:mock-cover');
            expect(hook2.result.current.displaySrc).toBe('blob:mock-cover');
        });

        hook1.unmount();
        hook2.unmount();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-cover');

        URL.createObjectURL = originalCreate;
        URL.revokeObjectURL = originalRevoke;
    });

    it('evicts oldest cached blobs when exceeding the 24 MB byte budget', async () => {
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        URL.createObjectURL = vi.fn(() => 'blob:mock-budget');
        URL.revokeObjectURL = vi.fn();

        const makeBigBlob = () => ({ size: 10 * 1024 * 1024 }) as Blob;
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

        // 30 MB > 24 MB budget -> b1 must have been evicted and must re-fetch if requested again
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

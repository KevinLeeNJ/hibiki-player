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
});

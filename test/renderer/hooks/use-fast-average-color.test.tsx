// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const extractorMock = vi.hoisted(() => ({
    extractCoverColorFromUrl: vi.fn(),
}));

vi.mock('/@/renderer/utils/cover-color-extractor', () => ({
    extractCoverColorFromUrl: extractorMock.extractCoverColorFromUrl,
}));

import {
    clearFastAverageColorCache,
    useFastAverageColor,
} from '/@/renderer/hooks/use-fast-average-color';

describe('useFastAverageColor cache', () => {
    beforeEach(() => {
        clearFastAverageColorCache();
        extractorMock.extractCoverColorFromUrl.mockReset();
        extractorMock.extractCoverColorFromUrl.mockResolvedValue({
            background: 'rgb(12, 34, 56)',
            hex: '#0c2238',
            isDark: true,
            isLight: false,
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('reuses cached extracted color on subsequent mounts without re-extracting', async () => {
        const first = renderHook(() =>
            useFastAverageColor({
                algorithm: 'dominant',
                default: '#38bdf8',
                src: 'https://example.com/art.jpg',
                srcLoaded: true,
            }),
        );

        await waitFor(() => expect(first.result.current.background).toBe('rgb(12, 34, 56)'));
        expect(extractorMock.extractCoverColorFromUrl).toHaveBeenCalledTimes(1);

        const second = renderHook(() =>
            useFastAverageColor({
                algorithm: 'dominant',
                default: '#38bdf8',
                src: 'https://example.com/art.jpg',
                srcLoaded: true,
            }),
        );

        expect(second.result.current.background).toBe('rgb(12, 34, 56)');
        expect(second.result.current.isLoading).toBe(false);
        expect(extractorMock.extractCoverColorFromUrl).toHaveBeenCalledTimes(1);
    });

    it('deduplicates concurrent in-flight extraction requests', async () => {
        const first = renderHook(() =>
            useFastAverageColor({
                algorithm: 'dominant',
                default: '#38bdf8',
                src: 'https://example.com/shared.jpg',
                srcLoaded: true,
            }),
        );
        const second = renderHook(() =>
            useFastAverageColor({
                algorithm: 'dominant',
                default: '#38bdf8',
                src: 'https://example.com/shared.jpg',
                srcLoaded: true,
            }),
        );

        await waitFor(() => expect(first.result.current.background).toBe('rgb(12, 34, 56)'));
        await waitFor(() => expect(second.result.current.background).toBe('rgb(12, 34, 56)'));

        expect(extractorMock.extractCoverColorFromUrl).toHaveBeenCalledTimes(1);
        expect(extractorMock.extractCoverColorFromUrl).toHaveBeenCalledWith(
            'https://example.com/shared.jpg',
        );
    });
});

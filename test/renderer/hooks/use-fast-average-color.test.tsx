// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const facMock = vi.hoisted(() => ({
    destroy: vi.fn(),
    getColorAsync: vi.fn(),
}));

vi.mock('fast-average-color', () => ({
    FastAverageColor: vi.fn(() => facMock),
}));

import {
    clearFastAverageColorCache,
    useFastAverageColor,
} from '/@/renderer/hooks/use-fast-average-color';

describe('useFastAverageColor cache', () => {
    beforeEach(() => {
        clearFastAverageColorCache();
        facMock.destroy.mockReset();
        facMock.getColorAsync.mockReset();
        facMock.getColorAsync.mockResolvedValue({
            isDark: true,
            isLight: false,
            rgb: 'rgb(12, 34, 56)',
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('reuses cached average color on subsequent mounts without invoking FastAverageColor again', async () => {
        const first = renderHook(() =>
            useFastAverageColor({
                algorithm: 'dominant',
                default: '#38bdf8',
                src: 'https://example.com/art.jpg',
                srcLoaded: true,
            }),
        );

        await waitFor(() => expect(first.result.current.background).toBe('rgb(12, 34, 56)'));
        expect(facMock.getColorAsync).toHaveBeenCalledTimes(1);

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
        expect(facMock.getColorAsync).toHaveBeenCalledTimes(1);
    });

    it('deduplicates concurrent in-flight requests and samples with step=4', async () => {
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

        expect(facMock.getColorAsync).toHaveBeenCalledTimes(1);
        expect(facMock.getColorAsync).toHaveBeenCalledWith(
            'https://example.com/shared.jpg',
            expect.objectContaining({
                algorithm: 'dominant',
                mode: 'speed',
                step: 4,
            }),
        );
    });
});

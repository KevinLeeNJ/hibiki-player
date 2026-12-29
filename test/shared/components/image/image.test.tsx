// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('/@/shared/components/icon/icon', () => ({
    AppIcon: { emptyArtistImage: () => null, emptyImage: () => null },
    Icon: ({ icon }: { icon: string }) => <span data-icon={icon} />,
}));

vi.mock('/@/shared/components/skeleton/skeleton', () => ({
    Skeleton: ({
        className,
        containerClassName,
    }: {
        className?: string;
        containerClassName?: string;
    }) => (
        <div className={containerClassName} data-testid="skeleton-container">
            <div className={className} data-testid="skeleton" />
        </div>
    ),
}));

vi.mock('/@/shared/hooks/use-in-viewport', () => ({
    useInViewport: () => ({ inViewport: true, ref: () => {} }),
}));

vi.mock('/@/shared/components/image/use-native-image', () => ({
    requiresAuthenticatedFetch: () => false,
    useNativeImage: ({ request }: { request?: { url: string } }) => ({
        displaySrc: request?.url,
        isError: false,
    }),
}));

import { BaseImage, clearLoadedImageCacheKeys } from '/@/shared/components/image/image';
import { resetImageSchedulerForTest } from '/@/shared/components/image/image-scheduler';

describe('BaseImage error placeholder', () => {
    beforeEach(() => {
        clearLoadedImageCacheKeys();
        resetImageSchedulerForTest();
    });
    afterEach(() => {
        clearLoadedImageCacheKeys();
        resetImageSchedulerForTest();
        cleanup();
    });

    it('switches to placeholder on img error and resets when src changes', () => {
        const onError = vi.fn();
        const { rerender } = render(
            <BaseImage
                enableViewport={false}
                onError={onError}
                src="https://example.com/broken.jpg"
                unloaderIcon="emptyArtistImage"
            />,
        );

        const img = document.querySelector('img');
        expect(img).toBeTruthy();

        fireEvent.error(img!);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(document.querySelector('img')).toBeNull();
        expect(screen.getByTestId('image-placeholder')).toBeTruthy();

        rerender(
            <BaseImage
                enableViewport={false}
                onError={onError}
                src="https://example.com/recovered.jpg"
                unloaderIcon="emptyArtistImage"
            />,
        );
        expect(document.querySelector('img')?.getAttribute('src')).toBe(
            'https://example.com/recovered.jpg',
        );
    });

    it('renders skeleton instead of placeholder while isLoading is true and src is undefined', () => {
        render(
            <BaseImage
                enableViewport={false}
                isLoading={true}
                src={undefined}
                unloaderIcon="emptyArtistImage"
            />,
        );
        expect(screen.getByTestId('skeleton')).toBeTruthy();
        expect(screen.queryByTestId('image-placeholder')).toBeNull();
    });

    it('keeps skeleton behind img until onLoad and remembers failed URLs across remounts', () => {
        const { unmount } = render(
            <BaseImage
                enableViewport={false}
                src="https://example.com/slow-fail.jpg"
                unloaderIcon="emptyArtistImage"
            />,
        );

        const img = document.querySelector('img');
        expect(img).toBeTruthy();
        expect(screen.getByTestId('skeleton')).toBeTruthy();

        fireEvent.error(img!);
        expect(screen.getByTestId('image-placeholder')).toBeTruthy();
        unmount();

        // Remounting after scroll out/in skips img fetch and shows placeholder immediately.
        const onError = vi.fn();
        render(
            <BaseImage
                enableViewport={false}
                onError={onError}
                src="https://example.com/slow-fail.jpg"
                unloaderIcon="emptyArtistImage"
            />,
        );
        expect(document.querySelector('img')).toBeNull();
        expect(screen.getByTestId('image-placeholder')).toBeTruthy();
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it('renders skeleton inside absolute overlay container without leaking outer image class', () => {
        render(
            <BaseImage
                className="custom-inner"
                containerClassName="custom-outer"
                enableViewport={false}
                src="https://example.com/loading.jpg"
                unloaderIcon="emptyAlbumImage"
            />,
        );

        const skeletonContainer = screen.getByTestId('skeleton-container');
        const skeleton = screen.getByTestId('skeleton');
        expect(skeletonContainer.className).toContain('loaderOverlay');
        expect(skeleton.className).not.toContain('custom-inner');
        expect(skeleton.className).not.toContain('custom-outer');
    });
});

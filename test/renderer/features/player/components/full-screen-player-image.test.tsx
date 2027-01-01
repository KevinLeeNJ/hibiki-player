// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    currentSong: null as null | Record<string, unknown>,
    useItemImageRequest: vi.fn(),
    useItemImageUrl: vi.fn(),
}));

vi.mock('/@/renderer/utils', () => ({ formatPartialIsoDateUTC: vi.fn() }));
vi.mock('/@/shared/components/flex/flex', () => ({ Flex: 'div' }));
vi.mock('/@/shared/components/center/center', () => ({ Center: 'div' }));
vi.mock('/@/shared/components/icon/icon', () => ({ Icon: () => null }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock('/@/renderer/components/item-image/item-image', () => ({
    useItemImageRequest: (args: unknown) => mocks.useItemImageRequest(args),
    useItemImageUrl: (args: unknown) => mocks.useItemImageUrl(args),
}));
vi.mock('/@/renderer/components/item-image/use-entity-cover', () => ({
    useLibraryCover: (
        item: null | undefined | { imageId?: null | string; imageUrl?: null | string },
    ) => ({
        id: item?.imageId ?? undefined,
        isLoading: false,
        onError: vi.fn(),
        src: item?.imageUrl ?? undefined,
    }),
}));
vi.mock('/@/renderer/features/player/components/shared-full-screen-player-metadata', () => ({
    SharedFullscreenPlayerMetadata: () => null,
}));
vi.mock('/@/renderer/store', () => ({
    PlayerItem: { ALBUM: 'album', ARTIST: 'artist', TITLE: 'title' },
    useFullScreenPlayerStore: (selector?: (s: { useImageAspectRatio: boolean }) => unknown) =>
        selector
            ? selector({ useImageAspectRatio: false })
            : { coverArtSize: 80, titleDisplayType: 'default', titleLineCount: 1 },
    useGeneralSettings: () => ({ blurExplicitImages: false, playerItems: [] }),
    useNativeAspectRatio: () => false,
    usePlayerData: () => ({ nextSong: undefined }),
    usePlayerSong: () => mocks.currentSong,
}));
vi.mock('/@/shared/components/image/image-cache-registry', () => ({
    getBestLoadedFallbackUrl: () => undefined,
    recordLoadedImage: vi.fn(),
}));

import { FullScreenPlayerImage } from '/@/renderer/features/player/components/full-screen-player-image';

describe('FullScreenPlayerImage', () => {
    afterEach(() => {
        cleanup();
        mocks.currentSong = null;
        mocks.useItemImageRequest.mockReset();
        mocks.useItemImageUrl.mockReset();
    });

    it('passes imageUrl fallback to useItemImageRequest and renders bilibili cover art', () => {
        const coverUrl = 'https://i0.hdslb.com/bfs/archive/demo.jpg';
        mocks.currentSong = {
            _serverId: 'online:bili',
            _uniqueId: 'u1',
            id: 'bili:BV1xx',
            imageId: null,
            imageUrl: coverUrl,
        };
        mocks.useItemImageRequest.mockReturnValue({
            assetKey: coverUrl,
            cacheKey: coverUrl,
            url: coverUrl,
        });
        mocks.useItemImageUrl.mockReturnValue(undefined);

        const { container } = render(<FullScreenPlayerImage />);
        expect(mocks.useItemImageRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                id: undefined,
                imageUrl: coverUrl,
                serverId: 'online:bili',
            }),
        );
        const img = container.querySelector('img');
        expect(img).toBeTruthy();
        expect(img?.getAttribute('src')).toBe(coverUrl);
    });

    it('updates rendered cover immediately when url resolves for the same songId', () => {
        const resolvedUrl = 'hibiki-cover://localhost/cache/?k=sg-1:1000';
        mocks.currentSong = {
            _serverId: 'srv-1',
            _uniqueId: 'u-same',
            id: 'sg-1',
            imageId: 'sg-1&_=2025-01-01T00:00:00Z',
            imageUrl: null,
        };
        mocks.useItemImageRequest.mockReturnValue(undefined);
        mocks.useItemImageUrl.mockReturnValue(undefined);

        const { container, rerender } = render(<FullScreenPlayerImage isVisible={false} />);
        expect(container.querySelector('img')).toBeNull();

        mocks.useItemImageRequest.mockReturnValue({
            assetKey: 'subsonic:srv-1::sg-1&_=2025-01-01T00:00:00Z',
            cacheKey: 'subsonic:srv-1::sg-1&_=2025-01-01T00:00:00Z:1000',
            url: resolvedUrl,
        });
        rerender(<FullScreenPlayerImage isVisible={true} />);

        const img = container.querySelector('img');
        expect(img).toBeTruthy();
        expect(img?.getAttribute('src')).toBe(resolvedUrl);
    });
});

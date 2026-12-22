// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

const enrichmentMock = vi.hoisted(() => ({
    useEnrichedEntityImage: vi.fn(),
}));

const itemImagePropsSpy = vi.hoisted(() => vi.fn());

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@mantine/modals', () => ({
    openContextModal: vi.fn(),
}));

vi.mock('/@/renderer/features/metadata-enrichment/use-metadata-enrichment', () => ({
    useEnrichedEntityImage: enrichmentMock.useEnrichedEntityImage,
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: (props: Record<string, unknown>) => {
        itemImagePropsSpy(props);
        return (
            <img
                alt="item-image"
                data-id={String(props.id ?? '')}
                data-loading={String(Boolean(props.isLoading))}
                src={typeof props.src === 'string' ? props.src : undefined}
            />
        );
    },
    useItemImageUrl: ({ id, imageUrl }: { id?: string; imageUrl?: string }) => {
        if (imageUrl) return imageUrl;
        if (id) return `https://server.test/cover/${id}`;
        return undefined;
    },
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => ({ id: 'srv-1' }),
    useImagePlaceholderPriority: () => [],
}));

vi.mock('/@/shared/hooks/use-image-hash-url', () => ({
    useImageHashUrl: () => undefined,
}));

vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ icon }: { icon: string }) => <span data-testid={`icon-${icon}`} />,
}));

vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

vi.mock('/@/shared/components/flex/flex', () => ({
    Flex: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: () => null,
    ActionIconGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({
        addToQueueByData: vi.fn(),
        addToQueueByFetch: vi.fn(),
    }),
}));

vi.mock('/@/renderer/features/shared/components/play-button-group', () => ({
    LONG_PRESS_PLAY_BEHAVIOR: {},
    PlayTooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('/@/renderer/features/shared/hooks/use-play-button-click', () => ({
    usePlayButtonClick: () => ({ handlers: {}, props: {} }),
}));

import { DragPreview } from '/@/renderer/components/drag-preview/drag-preview';
import { ContextMenuPreview } from '/@/renderer/features/context-menu/components/context-menu-preview';
import { LibraryCommandItem } from '/@/renderer/features/search/components/library-command-item';
import { LibraryItem } from '/@/shared/types/domain-types';
import { DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';

describe('Artist image enrichment in previews and search items', () => {
    beforeEach(() => {
        enrichmentMock.useEnrichedEntityImage.mockReset();
        itemImagePropsSpy.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('renders enriched artist avatar in ContextMenuPreview instead of server placeholder', () => {
        enrichmentMock.useEnrichedEntityImage.mockReturnValue({
            enrichedImageUrl: 'https://cdn.test/enriched-niigo.jpg',
            isExternalFirst: true,
            shouldDeferPrimary: false,
        });

        render(
            <ContextMenuPreview
                items={[{ _serverId: 'srv-1', imageId: 'ar-1', name: '25時、ナイトコードで。' }]}
                itemType={LibraryItem.ALBUM_ARTIST}
            />,
        );

        const img = screen.getByRole('img', { name: '25時、ナイトコードで。' });
        expect(img.getAttribute('src')).toBe('https://cdn.test/enriched-niigo.jpg');
    });

    it('defers raw server image while external artist enrichment is pending in ContextMenuPreview', () => {
        enrichmentMock.useEnrichedEntityImage.mockReturnValue({
            enrichedImageUrl: undefined,
            isExternalFirst: true,
            shouldDeferPrimary: true,
        });

        render(
            <ContextMenuPreview
                items={[{ _serverId: 'srv-1', imageId: 'ar-1', name: '25時、ナイトコードで。' }]}
                itemType={LibraryItem.ALBUM_ARTIST}
            />,
        );

        expect(screen.queryByRole('img')).toBeNull();
        expect(screen.getByTestId('icon-artist')).toBeTruthy();
    });

    it('falls back to primary server image when enriched image errors in ContextMenuPreview', () => {
        enrichmentMock.useEnrichedEntityImage.mockReturnValue({
            enrichedImageUrl: 'https://cdn.test/broken.jpg',
            isExternalFirst: true,
            shouldDeferPrimary: false,
        });

        render(
            <ContextMenuPreview
                items={[{ _serverId: 'srv-1', imageId: 'ar-1', name: '25時、ナイトコードで。' }]}
                itemType={LibraryItem.ALBUM_ARTIST}
            />,
        );

        const img = screen.getByRole('img', { name: '25時、ナイトコードで。' });
        expect(img.getAttribute('src')).toBe('https://cdn.test/broken.jpg');

        fireEvent.error(img);

        expect(screen.getByRole('img').getAttribute('src')).toBe('https://server.test/cover/ar-1');
    });

    it('uses enriched artist image and ALBUM_ARTIST icon fallback in DragPreview', () => {
        enrichmentMock.useEnrichedEntityImage.mockReturnValue({
            enrichedImageUrl: 'https://cdn.test/drag-artist.jpg',
            isExternalFirst: true,
            shouldDeferPrimary: false,
        });

        const { unmount } = render(
            <DragPreview
                data={{
                    id: ['ar-1'],
                    item: [{ _serverId: 'srv-1', imageId: 'ar-1', name: 'A-39' }],
                    itemType: LibraryItem.ALBUM_ARTIST,
                    operation: [DragOperation.ADD],
                    type: DragTarget.ALBUM_ARTIST,
                }}
            />,
        );

        expect(screen.getByRole('img', { name: 'A-39' }).getAttribute('src')).toBe(
            'https://cdn.test/drag-artist.jpg',
        );
        unmount();

        enrichmentMock.useEnrichedEntityImage.mockReturnValue({
            enrichedImageUrl: undefined,
            isExternalFirst: true,
            shouldDeferPrimary: false,
        });

        render(
            <DragPreview
                data={{
                    id: ['ar-2'],
                    item: [{ _serverId: 'srv-1', name: 'No Image Artist' }],
                    itemType: LibraryItem.ALBUM_ARTIST,
                    operation: [DragOperation.ADD],
                    type: DragTarget.ALBUM_ARTIST,
                }}
            />,
        );

        expect(screen.getByTestId('icon-artist')).toBeTruthy();
    });

    it('passes enriched artist image into ItemImage in LibraryCommandItem', () => {
        enrichmentMock.useEnrichedEntityImage.mockReturnValue({
            enrichedImageUrl: 'https://cdn.test/search-artist.jpg',
            isExternalFirst: true,
            shouldDeferPrimary: false,
        });

        render(
            <LibraryCommandItem
                id="ar-1"
                imageId="ar-1"
                imageUrl={null}
                itemType={LibraryItem.ALBUM_ARTIST}
                title="25時、ナイトコードで。"
            />,
        );

        const lastProps = itemImagePropsSpy.mock.calls.at(-1)?.[0];
        expect(lastProps?.src).toBe('https://cdn.test/search-artist.jpg');
        expect(lastProps?.id).toBeUndefined();
    });
});

// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ItemCard, ItemCardProps } from '/@/renderer/components/item-card/item-card';
import { LibraryItem } from '/@/shared/types/domain-types';

vi.mock('/@/renderer/store', () => ({
    useShowFavorites: () => true,
    useShowRatings: () => true,
}));

vi.mock('/@/renderer/features/metadata-enrichment/use-metadata-enrichment', () => ({
    useEnrichedEntityImage: () => ({ enrichedImageUrl: 'backup' }),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: ({
        enableViewport,
        onError,
        src,
    }: {
        enableViewport: boolean;
        onError: () => void;
        src: string;
    }) => <img alt="cover" data-viewport={enableViewport} onError={onError} src={src} />,
}));

vi.mock('/@/renderer/components/item-card/item-card-controls', () => ({
    ItemCardControls: ({ type }: { type: string }) => <button>{type}</button>,
}));

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('ItemCard layouts', () => {
    it.each(['compact', 'default', 'poster'] as const)(
        'preserves %s row placement, cover fallback and controls',
        (type) => {
            vi.stubGlobal('matchMedia', () => ({
                addEventListener: vi.fn(),
                matches: false,
                removeEventListener: vi.fn(),
            }));
            const data = {
                id: 'album',
                imageUrl: 'original',
                name: 'Track',
            } as ItemCardProps['data'];
            const onMore = vi.fn();
            render(
                <MantineProvider>
                    <MemoryRouter>
                        <ItemCard
                            controls={{ onMore }}
                            data={data}
                            itemType={LibraryItem.ALBUM}
                            rows={[{ format: () => 'Album title', id: 'title' }]}
                            type={type}
                            withControls
                        />
                    </MemoryRouter>
                </MantineProvider>,
            );
            const cover = screen.getByAltText('cover');
            const link = screen.getByRole('link');
            expect(link.contains(screen.getByText('Album title'))).toBe(type === 'compact');
            expect(cover.getAttribute('data-viewport')).toBe(String(type === 'poster'));
            expect(cover.getAttribute('src')).toBe('original');
            fireEvent.error(cover);
            expect(cover.getAttribute('src')).toBe('backup');
            fireEvent.mouseEnter(link);
            expect(screen.getByRole('button').textContent).toBe(type);
            fireEvent.contextMenu(screen.getByText('Album title'));
            expect(onMore).toHaveBeenCalledWith(
                expect.objectContaining({ item: data, itemType: LibraryItem.ALBUM }),
            );
        },
    );
});

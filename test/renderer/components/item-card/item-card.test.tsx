// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getDataRows, ItemCard, ItemCardProps } from '/@/renderer/components/item-card/item-card';
import {
    ItemListStateActions,
    useItemListState,
} from '/@/renderer/components/item-list/helpers/item-list-state';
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
    ItemCardControls: ({ type }: { type: string }) => (
        <button
            onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
            }}
            type="button"
        >
            {type}
        </button>
    ),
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

const LocationProbe = () => {
    const location = useLocation();
    return <output data-testid="location">{location.pathname}</output>;
};

const createAlbumFixture = () =>
    ({
        _itemType: LibraryItem.ALBUM,
        _serverId: 'local',
        albumArtistName: '犬儒乐队',
        albumArtists: [{ id: 'artist-1', name: '犬儒乐队' }],
        id: 'album-1',
        imageUrl: 'original',
        name: '犬儒',
    }) as unknown as ItemCardProps['data'];

const renderAlbumCard = (props: Partial<ItemCardProps> = {}) => {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
    const rows = getDataRows('poster').filter(
        (row) => row.id === 'name' || row.id === 'albumArtists',
    );
    return render(
        <MantineProvider>
            <MemoryRouter initialEntries={['/']}>
                <ItemCard
                    data={createAlbumFixture()}
                    itemType={LibraryItem.ALBUM}
                    rows={rows}
                    type="poster"
                    withControls
                    {...props}
                />
                <LocationProbe />
            </MemoryRouter>
        </MantineProvider>,
    );
};

describe('ItemCard full-card hit area', () => {
    it.each(['poster', 'compact'] as const)(
        'toggles %s checkboxes without replacing the selection or opening the item',
        (type) => {
            const first = createAlbumFixture()!;
            const second = { ...first, id: 'album-2' };
            const { result } = renderHook(() =>
                useItemListState(
                    () => [first, second],
                    (row) => (row as { id: string }).id,
                ),
            );
            const internalState = result.current;
            internalState.toggleSelected(second);
            const onClick = vi.fn();
            renderAlbumCard({
                controls: { onClick },
                enableMultiSelect: true,
                internalState,
                type,
            });
            const box = screen.getByRole('checkbox') as HTMLInputElement;
            fireEvent.click(box);
            expect(box.checked).toBe(true);
            expect(internalState.getSelected()).toEqual([first, second]);
            fireEvent.click(box);
            expect(box.checked).toBe(false);
            expect(internalState.getSelected()).toEqual([second]);
            expect(onClick).not.toHaveBeenCalled();
            expect(screen.getByTestId('location').textContent).toBe('/');
        },
    );

    it('navigates to album when clicking blank card container or artist row area', () => {
        const { container } = renderAlbumCard();
        const card = container.querySelector('div[class*="container"]') as HTMLElement;
        fireEvent.click(card);
        expect(screen.getByTestId('location').textContent).toBe('/library/albums/album-1');
    });

    it('navigates to album when clicking empty space in the artist row', () => {
        renderAlbumCard();
        const artistLink = screen.getByRole('link', { name: '犬儒乐队' });
        const artistRow = artistLink.closest('div[class*="row"]') ?? artistLink.parentElement!;
        fireEvent.click(artistRow);
        expect(screen.getByTestId('location').textContent).toBe('/library/albums/album-1');
    });

    it('navigates only to artist detail when clicking nested artist link', () => {
        renderAlbumCard();
        fireEvent.click(screen.getByRole('link', { name: '犬儒乐队' }));
        expect(screen.getByTestId('location').textContent).toBe('/library/album-artists/artist-1');
    });

    it('does not trigger card navigation when clicking hover control button', () => {
        const { container } = renderAlbumCard();
        const cover = screen.getByAltText('cover');
        const link = cover.closest('a')!;
        fireEvent.mouseEnter(link);
        const button = screen.getByRole('button', { name: 'poster' });
        fireEvent.click(button);
        expect(container).toBeTruthy();
        expect(screen.getByTestId('location').textContent).toBe('/');
    });

    it('does not navigate when enableNavigation is false', () => {
        const { container } = renderAlbumCard({ enableNavigation: false });
        const card = container.querySelector('div[class*="container"]') as HTMLElement;
        fireEvent.click(card);
        expect(screen.getByTestId('location').textContent).toBe('/');
    });

    it('delegates to controls.onClick instead of direct navigate when internalState is set', () => {
        vi.useFakeTimers();
        try {
            const onClick = vi.fn();
            const internalState = {
                extractRowId: (item: { id: string }) => item.id,
                isDragging: () => false,
                isSelected: () => false,
                subscribe: () => () => {},
            } as unknown as ItemListStateActions;
            const { container } = renderAlbumCard({ controls: { onClick }, internalState });
            expect(screen.queryByRole('checkbox')).toBeNull();
            const card = container.querySelector('div[class*="container"]') as HTMLElement;
            fireEvent.click(card);
            vi.advanceTimersByTime(50);
            expect(onClick).toHaveBeenCalledTimes(1);
            expect(screen.getByTestId('location').textContent).toBe('/');
        } finally {
            vi.useRealTimers();
        }
    });
});

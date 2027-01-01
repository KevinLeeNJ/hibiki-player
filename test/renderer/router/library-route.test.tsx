// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { useListContext } from '/@/renderer/context/list-context';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { ItemListKey as Key } from '/@/shared/types/types';

vi.mock('/@/renderer/features/shared/components/animated-page', () => ({
    AnimatedPage: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('/@/renderer/features/shared/components/page-error-boundary', () => ({
    PageErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('/@/renderer/features/shared/components/list-with-sidebar-container', () => ({
    ListWithSidebarContainer: ({ children }: { children: ReactNode }) => <aside>{children}</aside>,
}));
vi.mock('/@/renderer/store/app.store', () => ({ usePageSidebar: () => [true, vi.fn()] }));

afterEach(cleanup);

function List() {
    const { setItemCount, ...context } = useListContext();
    return <button onClick={() => setItemCount?.(123)}>{JSON.stringify(context)}</button>;
}

function ResultCount() {
    const { itemCount } = useListContext();
    return <span>{itemCount}</span>;
}

it.each([
    [Key.ALBUM, '/:albumArtistId', Key.ALBUM_ARTIST_ALBUM, { artistIds: ['id'] }],
    [Key.SONG, '/:albumArtistId', Key.ALBUM_ARTIST_SONG, { artistIds: ['id'] }],
    [Key.SONG, '/:genreId', Key.GENRE_SONG, { genreIds: ['id'] }],
    [Key.ALBUM, '/:genreId', Key.GENRE_ALBUM, { genreIds: ['id'] }],
    [Key.PLAYLIST, '/:playlistId', Key.PLAYLIST, undefined],
    [Key.GENRE, '/id', Key.GENRE, undefined],
    [Key.ARTIST, '/id', Key.ARTIST, undefined],
    [Key.ALBUM_ARTIST, '/id', Key.ALBUM_ARTIST, undefined],
] as const)(
    'selects the correct list context for %s at %s',
    (listKey, path, pageKey, customFilters) => {
        render(
            <MemoryRouter initialEntries={['/id']}>
                <Routes>
                    <Route
                        element={
                            <LibraryRoute header={<ResultCount />} listKey={listKey}>
                                <List />
                            </LibraryRoute>
                        }
                        path={path}
                    />
                </Routes>
            </MemoryRouter>,
        );
        const button = screen.getByRole('button');
        expect(JSON.parse(button.textContent!)).toEqual({
            customFilters,
            id: path.includes(':') ? 'id' : undefined,
            isSidebarOpen: customFilters ? true : undefined,
            pageKey,
        });
        expect(Boolean(button.closest('aside'))).toBe(Boolean(customFilters));
        fireEvent.click(button);
        expect(screen.getByText('123')).toBeDefined();
    },
);

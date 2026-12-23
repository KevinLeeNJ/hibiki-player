// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LibraryList from '/@/renderer/features/shared/components/library-list';
import { LibraryItem, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import {
    ListDisplayType as Display,
    ItemListKey,
    ListPaginationType as Pagination,
} from '/@/shared/types/types';

(globalThis as { React?: typeof React }).React = React;

const mocks = vi.hoisted(() => ({
    detail: vi.fn<(props: Record<string, unknown>) => null>(() => null),
    grid: vi.fn<(props: Record<string, unknown>) => null>(() => null),
    infinite: vi.fn(() => ({
        dataVersion: 7,
        getItem: vi.fn(),
        itemCount: 120,
        loadedItems: ['all'],
    })),
    paginated: vi.fn(() => ({ data: ['page'], pageCount: 6, totalItemCount: 120 })),
    play: vi.fn(() => ({ onDoubleClick: vi.fn() })),
    table: vi.fn<(props: Record<string, unknown>) => null>(() => null),
}));
vi.mock('/@/renderer/components/item-list/helpers/item-list-infinite-loader', () => ({
    useItemListInfiniteLoader: mocks.infinite,
}));
vi.mock('/@/renderer/components/item-list/helpers/item-list-paginated-loader', () => ({
    useItemListPaginatedLoader: mocks.paginated,
}));
vi.mock('/@/renderer/components/item-list/helpers/use-grid-rows', () => ({
    useGridRows: () => [],
}));
vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-reorder', () => ({
    useItemListColumnReorder: () => ({}),
}));
vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-resize', () => ({
    useItemListColumnResize: () => ({}),
}));
vi.mock('/@/renderer/components/item-list/helpers/use-item-list-scroll-persist', () => ({
    useItemListScrollPersist: () => ({ scrollOffset: 32 }),
}));
vi.mock('/@/renderer/components/item-list/item-detail-list/item-detail-list', () => ({
    ItemDetailList: mocks.detail,
}));
vi.mock('/@/renderer/components/item-list/item-grid-list/item-grid-list', () => ({
    ItemGridList: mocks.grid,
}));
vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list', () => ({
    ItemTableList: mocks.table,
}));
vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-column', () => ({
    ItemTableListColumn: vi.fn(),
}));
vi.mock('/@/renderer/components/item-list/item-list-pagination/item-list-pagination', () => ({
    ItemListWithPagination: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('/@/renderer/components/item-list/item-list-pagination/use-item-list-pagination', () => ({
    useItemListPagination: () => ({ currentPage: 2 }),
}));
vi.mock('/@/renderer/features/songs/hooks/use-song-list-play-controls', () => ({
    useSongListPlayControls: mocks.play,
}));
vi.mock('/@/renderer/store', () => ({
    useGeneralSettings: () => ({ enableGridMultiSelect: true }),
    usePlayerSong: () => ({ id: 'playing' }),
}));

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

const kinds = ['ALBUM', 'ALBUM_ARTIST', 'ARTIST', 'GENRE', 'PLAYLIST', 'SONG'] as const;
describe.each(kinds)('library list %s', (kind) => {
    const displays = [Display.GRID, Display.TABLE];
    if (kind === 'ALBUM') displays.push(Display.DETAIL);
    for (const display of displays) {
        it.each([Pagination.INFINITE, Pagination.PAGINATED])(display + ' / %s', (pagination) => {
            const paged = pagination === Pagination.PAGINATED;
            const loader = {
                eventKey: 'event',
                itemsPerPage: 20,
                itemType: LibraryItem[kind],
                listCountQuery: { queryKey: ['count'] },
                listQueryFn: vi.fn(),
                query: {},
                serverId: 'server',
            };
            const settings = {
                detail: { enableHeader: false },
                display,
                grid: { itemsPerRow: 6, itemsPerRowEnabled: true },
                itemsPerPage: 20,
                pagination,
                table: { enableHeader: false },
            };
            render(
                <LibraryList
                    listKey={ItemListKey[kind]}
                    loader={loader}
                    settings={settings as React.ComponentProps<typeof LibraryList>['settings']}
                    songQuery={
                        kind === 'SONG'
                            ? { sortBy: SongListSort.NAME, sortOrder: SortOrder.ASC }
                            : undefined
                    }
                />,
            );
            expect(paged ? mocks.paginated : mocks.infinite).toHaveBeenCalledWith(
                paged ? { ...loader, currentPage: 2 } : loader,
            );
            const view =
                display === Display.TABLE
                    ? mocks.table
                    : display === Display.GRID
                      ? mocks.grid
                      : mocks.detail;
            const [props] = view.mock.calls[0];
            expect(props.data ?? props.items).toEqual(paged ? ['page'] : ['all']);
            if (!paged) expect(props.itemCount).toBe(120);
            if (display !== Display.DETAIL) expect(props.enableExpansion).toBe(kind === 'ALBUM');
            if (display === Display.TABLE) {
                expect(props.startRowIndex).toBe(paged ? 40 : undefined);
                expect(props.activeRowId).toBe(kind === 'SONG' ? 'playing' : undefined);
            } else expect(props.currentPage).toBe(paged ? 2 : undefined);
            if (display === Display.GRID) {
                expect(props.itemsPerRow).toBe(6);
                expect(props.initialTop).toEqual(
                    paged && kind === 'SONG' ? undefined : { to: 32, type: 'offset' },
                );
            } else expect(props.enableHeader).toBe(false);
            expect(mocks.play).toHaveBeenCalledTimes(kind === 'SONG' ? 1 : 0);
        });
    }
});

// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import imageStyles from '/@/renderer/components/item-list/item-table-list/columns/image-column.module.css';
import titleStyles from '/@/renderer/components/item-list/item-table-list/columns/title-combined-column.module.css';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { SEPARATOR_STRING } from '/@/shared/api/utils';
import { LibraryItem } from '/@/shared/types/domain-types';
import { TableColumn } from '/@/shared/types/types';

beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

function renderColumn(
    id: TableColumn,
    fields: Record<string, unknown>,
    itemType = LibraryItem.SONG,
    hasAlbumGroupColumn = true,
) {
    const item = { id: 'one', ...fields };
    const controls = { onMore: vi.fn() };
    const props = {
        columnIndex: 0,
        columns: [{ align: 'start', id }],
        controls,
        data: [],
        getRowHeight: () => 40,
        getRowItem: () => item,
        hasAlbumGroupColumn,
        internalState: { extractRowId: () => item.id, findItemIndex: () => 7 },
        itemType,
        rowIndex: 0,
        style: { height: 40 },
        tableId: 'test',
    } as unknown as ItemTableListColumn;
    const { container } = render(
        <QueryClientProvider client={new QueryClient()}>
            <MantineProvider>
                <MemoryRouter>
                    <ItemTableListColumn {...props} />
                </MemoryRouter>
            </MantineProvider>
        </QueryClientProvider>,
    );
    const cell = container.querySelector('[data-row-index="test-0"]')!;
    fireEvent.contextMenu(cell);
    expect(controls.onMore).toHaveBeenCalledWith(
        expect.objectContaining({ index: 7, item, itemType }),
    );
    return cell.textContent;
}

describe('table value cells', () => {
    it('renders zeroes, original release years and codec fallbacks', () => {
        expect(renderColumn(TableColumn.PLAY_COUNT, { playCount: 0 })).toBe('0');
        expect(renderColumn(TableColumn.CODEC, { codec: null, container: 'mp4' })).toBe('mp4');
        expect(
            renderColumn(TableColumn.RELEASE_YEAR, { originalYear: 1984, releaseYear: 2001 }),
        ).toBe(`1984${SEPARATOR_STRING}2001`);
    });
    it('keeps the subtitle out of queue rows while showing artists and album names', () => {
        const song = {
            _itemType: LibraryItem.SONG,
            artistName: 'Artist',
            artists: [],
            imageUrl: null,
            name: 'Title',
            trackSubtitle: 'Live',
        };
        expect(renderColumn(TableColumn.TITLE_COMBINED, song)).toBe('Title (Live)Artist');
        expect(renderColumn(TableColumn.TITLE_COMBINED, song, LibraryItem.QUEUE_SONG)).toBe(
            'TitleArtist',
        );
        const album = {
            _itemType: LibraryItem.ALBUM,
            albumArtistName: 'Band',
            albumArtists: [],
            imageUrl: null,
            name: 'Album',
        };
        expect(renderColumn(TableColumn.TITLE_COMBINED, album, LibraryItem.ALBUM)).toBe(
            'AlbumBand',
        );
    });

    it('distinguishes plain, artist and combined title data requirements', () => {
        const song = {
            _itemType: LibraryItem.SONG,
            artistName: '歌手',
            artists: [],
            name: '标题',
            trackSubtitle: 'Live',
        };
        expect(renderColumn(TableColumn.TITLE, song)).toBe('标题 (Live)');
        expect(renderColumn(TableColumn.TITLE_ARTIST, song)).toBe('标题 (Live)歌手');
        expect(renderColumn(TableColumn.TITLE_ARTIST, song, LibraryItem.QUEUE_SONG)).toBe(
            '标题歌手',
        );
        expect(renderColumn(TableColumn.TITLE_COMBINED, song)).toBe('');
        expect(renderColumn(TableColumn.TITLE, { name: null })).toBe('\u00a0');
        expect(renderColumn(TableColumn.TITLE, {})).toBe('');
        const folder = { _itemType: LibraryItem.FOLDER, name: 'Music' };
        for (const type of [TableColumn.TITLE_ARTIST, TableColumn.TITLE_COMBINED]) {
            expect(renderColumn(type, folder, LibraryItem.FOLDER)).toBe('Music');
        }
    });

    it('shares hover playback controls between standalone and title artwork', () => {
        const item = {
            _itemType: LibraryItem.SONG,
            artistName: 'Artist',
            artists: [],
            imageUrl: null,
            name: 'Title',
        };
        for (const type of [TableColumn.IMAGE, TableColumn.TITLE_COMBINED]) {
            renderColumn(type, item, LibraryItem.SONG, false);
            const styles = type === TableColumn.IMAGE ? imageStyles : titleStyles;
            const cover = document.querySelector('.' + styles.imageContainer)!;
            fireEvent.mouseEnter(cover);
            expect(
                cover.querySelector('.' + imageStyles.playButtonOverlay + ' button'),
            ).toBeTruthy();
            fireEvent.mouseLeave(cover);
            expect(cover.querySelector('button')).toBeNull();
            cleanup();
        }
    });

    it('separates null, missing, and unavailable folder cells', () => {
        expect(renderColumn(TableColumn.SIZE, { size: null })).toBe('\u00a0');
        expect(renderColumn(TableColumn.SIZE, {})).toBe('');
        expect(renderColumn(TableColumn.PLAY_COUNT, { playCount: 10 }, LibraryItem.FOLDER)).toBe(
            '\u00a0',
        );
    });
});

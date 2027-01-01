// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
        value: vi.fn().mockImplementation((query: string) => ({
            addEventListener: vi.fn(),
            addListener: vi.fn(),
            dispatchEvent: vi.fn(),
            matches: false,
            media: query,
            onchange: null,
            removeEventListener: vi.fn(),
            removeListener: vi.fn(),
        })),
        writable: true,
    });
});

afterEach(() => {
    cleanup();
});

import {
    getTableColumnHeaderLabel,
    TableColumnHeaderContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { TableColumn } from '/@/shared/types/types';

let mockLang: 'en' | 'zh' = 'zh';

const dict: Record<'en' | 'zh', Record<string, string>> = {
    en: {
        'table.column.album': 'ALBUM',
        'table.column.genre': 'GENRE',
        'table.column.title': 'TITLE',
        'table.column.year': 'YEAR',
    },
    zh: {
        'table.column.album': '专辑',
        'table.column.genre': '流派',
        'table.column.title': '标题',
        'table.column.year': '年份',
    },
};

vi.mock('react-i18next', () => ({
    initReactI18next: { init: vi.fn(), type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string) => dict[mockLang][key] ?? key,
    }),
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-context', () => ({
    useItemTableListColumnResizeLive: () => ({ current: null }),
}));

describe('table column header dynamic i18n', () => {
    it('translates headers dynamically via getTableColumnHeaderLabel', () => {
        const zhT = ((key: string) => dict.zh[key] ?? key) as Parameters<
            typeof getTableColumnHeaderLabel
        >[1];
        const enT = ((key: string) => dict.en[key] ?? key) as Parameters<
            typeof getTableColumnHeaderLabel
        >[1];

        expect(getTableColumnHeaderLabel(TableColumn.TITLE_COMBINED, zhT)).toBe('标题');
        expect(getTableColumnHeaderLabel(TableColumn.ALBUM, zhT)).toBe('专辑');
        expect(getTableColumnHeaderLabel(TableColumn.GENRE, zhT)).toBe('流派');
        expect(getTableColumnHeaderLabel(TableColumn.YEAR, zhT)).toBe('年份');

        expect(getTableColumnHeaderLabel(TableColumn.TITLE_COMBINED, enT)).toBe('TITLE');
        expect(getTableColumnHeaderLabel(TableColumn.ALBUM, enT)).toBe('ALBUM');
    });

    it('rerenders TableColumnHeaderContainer with the active language rather than module-load English', () => {
        mockLang = 'zh';
        const props = {
            ariaAttributes: {
                'aria-colindex': 1,
                role: 'gridcell' as const,
            },
            columnIndex: 0,
            columns: [{ align: 'start', id: TableColumn.TITLE_COMBINED, width: 200 }],
            controls: {},
            data: [],
            enableColumnReorder: false,
            enableColumnResize: false,
            enableHeader: true,
            internalState: {} as never,
            itemType: 'song' as never,
            rowIndex: 0,
            style: { width: 200 },
            tableId: 'songs',
            type: TableColumn.TITLE_COMBINED,
        };

        const { rerender } = render(
            <MantineProvider>
                <TableColumnHeaderContainer
                    {...(props as unknown as React.ComponentProps<
                        typeof TableColumnHeaderContainer
                    >)}
                />
            </MantineProvider>,
        );

        expect(screen.getByText('标题')).not.toBeNull();

        mockLang = 'en';
        rerender(
            <MantineProvider>
                <TableColumnHeaderContainer
                    {...(props as unknown as React.ComponentProps<
                        typeof TableColumnHeaderContainer
                    >)}
                    key="en"
                />
            </MantineProvider>,
        );

        expect(screen.getByText('TITLE')).not.toBeNull();
    });
});

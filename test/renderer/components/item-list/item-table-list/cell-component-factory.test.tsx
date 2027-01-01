// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const renderSpy = vi.fn();

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-column', () => ({
    ItemTableListColumn: (props: {
        dataVersion?: number;
        getRowItem?: (i: number) => unknown;
        rowIndex: number;
    }) => {
        const item = props.getRowItem?.(props.rowIndex) as undefined | { name?: string };
        renderSpy(item?.name ?? 'empty', props.dataVersion);
        return <div data-testid="cell">{item?.name ?? 'empty'}</div>;
    },
}));

import { createColumnCellComponent } from '/@/renderer/components/item-list/item-table-list/cell-component-factory';
import { LibraryItem } from '/@/shared/types/domain-types';
import { TableColumn } from '/@/shared/types/types';

const EMPTY_DATA: unknown[] = [];

describe('createColumnCellComponent memoization with ref-backed table data', () => {
    it('re-renders when dataVersion/getRowItem updates even while props.data stays a constant empty array', () => {
        renderSpy.mockClear();
        const Cell = createColumnCellComponent(TableColumn.TITLE, LibraryItem.QUEUE_SONG);
        const columns = [{ id: TableColumn.TITLE }] as any;
        const style = { height: 40, left: 0, top: 0, width: 200 };

        const firstSnapshot = [{ name: 'Track A' }];
        const secondSnapshot = [{ name: 'Track B' }];

        const baseProps = {
            ariaAttributes: { 'aria-colindex': 1, role: 'gridcell' as const },
            columnIndex: 0,
            columns,
            controls: {} as any,
            data: EMPTY_DATA,
            dataCount: 1,
            dataVersion: 1,
            getRowHeight: () => 40,
            getRowItem: (idx: number) => firstSnapshot[idx],
            internalState: {} as any,
            itemType: LibraryItem.QUEUE_SONG,
            playerContext: {} as any,
            rowIndex: 0,
            style,
            tableId: 'tbl-1',
        };

        const { getByTestId, rerender } = render(<Cell {...baseProps} />);
        expect(getByTestId('cell').textContent).toBe('Track A');
        expect(renderSpy).toHaveBeenCalledTimes(1);

        // Same version and accessor -> memo skips re-render
        rerender(<Cell {...baseProps} />);
        expect(renderSpy).toHaveBeenCalledTimes(1);

        // New dataVersion + getRowItem while keeping props.data === EMPTY_DATA -> re-renders
        rerender(
            <Cell
                {...baseProps}
                dataVersion={2}
                getRowItem={(idx: number) => secondSnapshot[idx]}
            />,
        );
        expect(getByTestId('cell').textContent).toBe('Track B');
        expect(renderSpy).toHaveBeenCalledTimes(2);
    });
});

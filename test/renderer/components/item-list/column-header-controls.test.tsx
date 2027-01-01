// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
    canDropColumn,
    ColumnResizeHandle,
} from '/@/renderer/components/item-list/column-header-controls';
import { DragTarget } from '/@/shared/types/drag-and-drop';
import { TableColumn } from '/@/shared/types/types';

afterEach(cleanup);

it('only reorders distinct columns from the same table', () => {
    const source = {
        id: [TableColumn.ALBUM],
        metadata: { tableId: 'a' },
        type: DragTarget.TABLE_COLUMN,
    };
    expect(canDropColumn(source, TableColumn.TITLE, 'a')).toBe(true);
    expect(canDropColumn(source, TableColumn.ALBUM, 'a')).toBe(false);
    expect(canDropColumn(source, TableColumn.TITLE, 'b')).toBe(false);
    expect(canDropColumn({ ...source, type: DragTarget.SONG }, TableColumn.TITLE, 'a')).toBe(false);
});

const props = {
    columnId: TableColumn.TITLE,
    initialWidth: 100,
    styles: {
        resizeHandle: 'handle',
        resizeHandleDisabled: 'disabled',
        resizeHandleDragging: 'dragging',
    },
};
it('previews the original drag delta and commits only once through the current handler', () => {
    const live = { clearColumnResizePreview: vi.fn(), scheduleColumnResizePreview: vi.fn() };
    const initial = vi.fn();
    const current = vi.fn();
    const { container, rerender } = render(
        <ColumnResizeHandle {...props} columnIndex={1} live={live} onResize={initial} />,
    );
    fireEvent.mouseDown(container.firstElementChild!, { clientX: 50 });
    fireEvent.mouseMove(document, { clientX: 2000 });
    expect(live.scheduleColumnResizePreview).toHaveBeenCalledWith(1, 1000);
    rerender(
        <ColumnResizeHandle
            {...props}
            columnIndex={1}
            initialWidth={1000}
            live={live}
            onResize={current}
        />,
    );
    fireEvent.mouseMove(document, { clientX: 75 });
    fireEvent.mouseUp(document);
    fireEvent.mouseUp(document);
    expect(initial).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledExactlyOnceWith({ columnId: props.columnId, width: 125 });
    expect(live.clearColumnResizePreview).toHaveBeenCalled();
});

it('handles detail columns without preview, disabled handles and cancelled drags', () => {
    const onResize = vi.fn();
    const { container, rerender, unmount } = render(
        <ColumnResizeHandle {...props} disabled onResize={onResize} />,
    );
    const start = () => fireEvent.mouseDown(container.firstElementChild!, { clientX: 150 });
    start();
    fireEvent.mouseUp(document);
    expect(onResize).not.toHaveBeenCalled();
    rerender(<ColumnResizeHandle {...props} onResize={onResize} />);
    start();
    fireEvent.mouseMove(document, { clientX: 10 });
    fireEvent.mouseUp(document);
    expect(onResize).toHaveBeenCalledWith({ columnId: props.columnId, width: 10 });
    start();
    unmount();
    fireEvent.mouseUp(document);
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
});

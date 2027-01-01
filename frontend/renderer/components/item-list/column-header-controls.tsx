import type { ItemTableListColumnResizeLiveContextValue } from '/@/renderer/components/item-list/item-table-list/item-table-list-context';
import type { ItemControls } from '/@/renderer/components/item-list/types';

import {
    attachClosestEdge,
    type Edge,
    extractClosestEdge,
} from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
    draggable,
    dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { disableNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/disable-native-drag-preview';
import clsx from 'clsx';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { dndUtils, DragData, DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';
import { TableColumn } from '/@/shared/types/types';

const columnData = (id: TableColumn, tableId: string) =>
    dndUtils.generateDragData(
        { id: [id], operation: [DragOperation.REORDER], type: DragTarget.TABLE_COLUMN },
        { tableId },
    );
export const canDropColumn = (
    { id, metadata, type }: DragData,
    columnId: TableColumn,
    tableId: string,
) => type === DragTarget.TABLE_COLUMN && id[0] !== columnId && metadata?.tableId === tableId;

interface ColumnResizeHandleProps {
    columnId: TableColumn;
    columnIndex?: number;
    disabled?: boolean;
    initialWidth: number;
    live?: ItemTableListColumnResizeLiveContextValue | null;
    onResize: ItemControls['onColumnResized'];
    styles: Record<string, string>;
}

export function ColumnResizeHandle(props: ColumnResizeHandleProps) {
    const { columnId, columnIndex, disabled, initialWidth, live, onResize, styles } = props;
    const [start, setStart] = useState<null | { width: number; x: number }>(null);
    const preview = useEffectEvent((width: number) => {
        if (columnIndex !== undefined) live?.scheduleColumnResizePreview(columnIndex, width);
    });
    const clear = useEffectEvent(() => live?.clearColumnResizePreview());
    const commit = useEffectEvent((width: number) => onResize?.({ columnId, width }));
    useEffect(() => {
        if (!start) return;
        let width = start.width;
        const move = (event: MouseEvent) => {
            width = Math.min(1000, Math.max(10, start.width + (event.clientX - start.x)));
            preview(width);
        };
        const end = () => {
            setStart(null);
            commit(width);
        };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', end, { once: true });
        return () => {
            document.removeEventListener('mousemove', move);
            document.removeEventListener('mouseup', end);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            clear();
        };
    }, [start, columnId, columnIndex]);

    return (
        <div
            className={clsx(styles.resizeHandle, styles.resizeHandleRight, {
                [styles.resizeHandleDisabled]: disabled,
                [styles.resizeHandleDragging]: !!start,
            })}
            onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!disabled) setStart({ width: initialWidth, x: event.clientX });
            }}
        />
    );
}

export function useColumnReorder(
    columnId: TableColumn,
    tableId: string,
    enabled: boolean,
    onReorder: ItemControls['onColumnReordered'],
) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [isDraggedOver, setIsDraggedOver] = useState<Edge | null>(null);

    useEffect(() => {
        const element = containerRef.current;
        if (!element || !enabled) return;
        const data = columnData(columnId, tableId);
        return combine(
            draggable({
                element,
                getInitialData: () => data,
                onDragStart: () => setIsDragging(true),
                onDrop: () => setIsDragging(false),
                onGenerateDragPreview: ({ nativeSetDragImage }) =>
                    disableNativeDragPreview({ nativeSetDragImage }),
            }),
            dropTargetForElements({
                canDrop: ({ source }) =>
                    canDropColumn(source.data as unknown as DragData, columnId, tableId),
                element,
                getData: ({ input }) =>
                    attachClosestEdge(data, {
                        allowedEdges: ['left', 'right'],
                        element,
                        input,
                    }),
                onDrag: ({ self }) => setIsDraggedOver(extractClosestEdge(self.data)),
                onDragLeave: () => setIsDraggedOver(null),
                onDrop: ({ self, source }) => {
                    onReorder?.({
                        columnIdFrom: (source.data.id as TableColumn[])[0],
                        columnIdTo: columnId,
                        edge: extractClosestEdge(self.data),
                    });
                    setIsDraggedOver(null);
                },
            }),
        );
    }, [columnId, enabled, onReorder, tableId]);
    return { containerRef, isDraggedOver, isDragging };
}

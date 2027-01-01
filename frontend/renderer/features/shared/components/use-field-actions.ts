import type { ItemGridListRowConfig, ItemTableListColumnConfig } from '/@/renderer/store';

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
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { dndUtils, DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';

export type Actions = ReturnType<typeof useFieldActions>;
export type Field = ItemGridListRowConfig | ItemTableListColumnConfig;
type Patch = Partial<Omit<ItemTableListColumnConfig, 'id'>>;

export function useFieldActions<T extends Field>(value: T[], onChange: (value: T[]) => void) {
    const current = useRef({ onChange, value });
    useLayoutEffect(() => {
        current.current = { onChange, value };
    });
    return useMemo(
        () => ({
            move(id: string, direction: -1 | 1) {
                const { onChange, value } = current.current;
                const index = value.findIndex((item) => item.id === id);
                const to = index + direction;
                if (index < 0 || to < 0 || to >= value.length) return;
                const next = [...value];
                [next[index], next[to]] = [next[to], next[index]];
                onChange(next);
            },
            patch(id: string, patch: Patch) {
                const { onChange, value } = current.current;
                onChange(value.map((item) => (item.id === id ? { ...item, ...patch } : item)));
            },
            reorder(idFrom: string, idTo: string, edge: Edge | null) {
                const { onChange, value } = current.current;
                const byId = new Map<string, T>(value.map((item) => [item.id, item]));
                if (!byId.has(idFrom) || !byId.has(idTo)) return;
                const ids = dndUtils.reorderById({
                    edge,
                    idFrom,
                    idTo,
                    list: value.map((item) => item.id),
                });
                onChange(ids.map((id) => byId.get(id)!));
            },
        }),
        [],
    );
}

export function useFieldDrag(id: string, type: DragTarget, { reorder }: Actions) {
    const ref = useRef<HTMLDivElement>(null);
    const handle = useRef<HTMLButtonElement>(null);
    const [dragging, setDragging] = useState(false);
    const [edge, setEdge] = useState<Edge | null>(null);
    useEffect(() => {
        if (!ref.current || !handle.current) return;
        const dragData = () =>
            dndUtils.generateDragData({ id: [id], operation: [DragOperation.REORDER], type });
        return combine(
            draggable({
                element: handle.current,
                getInitialData: dragData,
                onDragStart: () => setDragging(true),
                onDrop: () => setDragging(false),
                onGenerateDragPreview: ({ nativeSetDragImage }) =>
                    disableNativeDragPreview({ nativeSetDragImage }),
            }),
            dropTargetForElements({
                canDrop: ({ source: { data } }) =>
                    data.type === type && Array.isArray(data.id) && data.id[0] !== id,
                element: ref.current,
                getData: ({ element, input }) =>
                    attachClosestEdge(dragData(), {
                        allowedEdges: ['top', 'bottom'],
                        element,
                        input,
                    }),
                onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
                onDragLeave: () => setEdge(null),
                onDrop: ({ self, source }) => {
                    const from = source.data.id;
                    if (Array.isArray(from)) reorder(from[0], id, extractClosestEdge(self.data));
                    setEdge(null);
                },
            }),
        );
    }, [id, reorder, type]);
    return { dragging, edge, handle, ref };
}

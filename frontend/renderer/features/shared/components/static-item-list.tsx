import { useGridRows } from '/@/renderer/components/item-list/helpers/use-grid-rows';
import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { ItemGridList } from '/@/renderer/components/item-list/item-grid-list/item-grid-list';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { useGeneralSettings, useListSettings, usePlayerSong } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey, ListDisplayType } from '/@/shared/types/types';

export interface StaticItemListProps {
    activeRowId?: string;
    data: unknown[];
    enableDrag?: boolean;
    enableExpansion?: boolean;
    enableSelection?: boolean;
    getRowId?: ((item: unknown) => string) | string;
    itemType: LibraryItem;
    listKey: ItemListKey;
    onRangeChanged?: (range: { startIndex: number; stopIndex: number }) => void;
    overrideControls?: Partial<ItemControls>;
}

export function StaticItemList({
    activeRowId,
    data,
    enableDrag = false,
    enableExpansion = false,
    enableSelection = true,
    getRowId,
    itemType,
    listKey,
    onRangeChanged,
    overrideControls,
}: StaticItemListProps) {
    const { display, grid, table } = useListSettings(listKey);
    const { enableGridMultiSelect } = useGeneralSettings();
    const currentSong = usePlayerSong();
    const rows = useGridRows(itemType, listKey, grid.size);
    const { handleColumnReordered } = useItemListColumnReorder({ itemListKey: listKey });
    const { handleColumnResized } = useItemListColumnResize({ itemListKey: listKey });

    if (display === ListDisplayType.GRID) {
        return (
            <ItemGridList
                data={data}
                enableDrag={enableDrag}
                enableExpansion={enableExpansion}
                enableMultiSelect={enableGridMultiSelect}
                gap={grid.itemGap}
                itemsPerRow={grid.itemsPerRowEnabled ? grid.itemsPerRow : undefined}
                itemType={itemType}
                onRangeChanged={onRangeChanged}
                overrideControls={overrideControls}
                rows={rows}
                size={grid.size}
            />
        );
    }

    return (
        <ItemTableList
            {...table}
            activeRowId={activeRowId ?? currentSong?.id}
            CellComponent={ItemTableListColumn}
            data={data}
            enableDrag={enableDrag}
            enableExpansion={enableExpansion}
            enableSelection={enableSelection}
            getRowId={getRowId}
            itemType={itemType}
            onColumnReordered={handleColumnReordered}
            onColumnResized={handleColumnResized}
            onRangeChanged={onRangeChanged}
            overrideControls={overrideControls}
        />
    );
}

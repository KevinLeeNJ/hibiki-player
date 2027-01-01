import {
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import {
    isOnlineRowItem,
    RowRatingControl,
} from '/@/renderer/components/item-list/shared/row-action-controls';
import { ItemListItem } from '/@/renderer/components/item-list/types';

export const RatingColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const row: null | number | undefined = rowItem?.[props.columns[props.columnIndex].id];

    if (!isOnlineRowItem(rowItem) && (typeof row === 'number' || row === null)) {
        return (
            <TableColumnContainer {...props}>
                <RowRatingControl
                    className={row ? undefined : 'hover-only-flex'}
                    controls={props.controls}
                    internalState={props.internalState}
                    item={rowItem as ItemListItem}
                    itemType={props.itemType}
                    value={row || 0}
                />
            </TableColumnContainer>
        );
    }

    return <TableColumnContainer {...props}>&nbsp;</TableColumnContainer>;
};

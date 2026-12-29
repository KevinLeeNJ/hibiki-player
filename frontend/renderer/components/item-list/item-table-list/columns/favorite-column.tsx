import {
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import {
    isOnlineRowItem,
    RowFavoriteButton,
} from '/@/renderer/components/item-list/shared/row-action-controls';
import { ItemListItem } from '/@/renderer/components/item-list/types';

export const FavoriteColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const row: boolean | undefined = rowItem?.[props.columns[props.columnIndex].id];
    const canLikeOnline =
        typeof rowItem?.id === 'string' && /^online:(wy|tx|kg):[^:]+$/.test(rowItem.id);

    if ((!isOnlineRowItem(rowItem) || canLikeOnline) && typeof row === 'boolean') {
        return (
            <TableColumnContainer {...props}>
                <RowFavoriteButton
                    className={row ? undefined : 'hover-only'}
                    controls={props.controls}
                    iconSize="md"
                    internalState={props.internalState}
                    isFavorite={row}
                    item={rowItem as ItemListItem}
                    itemType={props.itemType}
                />
            </TableColumnContainer>
        );
    }

    return <TableColumnContainer {...props}>&nbsp;</TableColumnContainer>;
};

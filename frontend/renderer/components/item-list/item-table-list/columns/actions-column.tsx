import {
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { RowActionsButton } from '/@/renderer/components/item-list/shared/row-action-controls';
import { ItemListItem } from '/@/renderer/components/item-list/types';

export const ActionsColumn = (props: ItemTableListInnerColumn) => {
    const row: any = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];

    if (row !== undefined) {
        return (
            <TableColumnContainer {...props}>
                <RowActionsButton
                    className="hover-only"
                    controls={props.controls}
                    iconSize="md"
                    internalState={props.internalState}
                    item={row as ItemListItem}
                    itemType={props.itemType}
                />
            </TableColumnContainer>
        );
    }

    return <TableColumnContainer {...props}>&nbsp;</TableColumnContainer>;
};

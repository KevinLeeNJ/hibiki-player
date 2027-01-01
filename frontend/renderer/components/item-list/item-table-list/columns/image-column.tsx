import type { ItemListItem } from '/@/renderer/components/item-list/types';

import clsx from 'clsx';

import styles from './image-column.module.css';
import { TableCover } from './table-cover';

import {
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { Icon } from '/@/shared/components/icon/icon';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { LibraryItem } from '/@/shared/types/domain-types';

export function ImageColumn(props: ItemTableListInnerColumn) {
    const item = (props.getRowItem?.(props.rowIndex) ?? props.data[props.rowIndex]) as ItemListItem;
    if (typeof item?.id === 'string') {
        return (
            <TableColumnContainer {...props}>
                <TableCover cell={props} item={item} variant="image" />
            </TableColumnContainer>
        );
    }
    if (item?._itemType === LibraryItem.FOLDER && !item.imageId && !item.imageUrl) {
        return (
            <TableColumnContainer {...props}>
                <Icon className={styles.folderIcon} icon="folder" size="2xl" />
            </TableColumnContainer>
        );
    }

    return (
        <TableColumnContainer {...props}>
            <div
                className={clsx(styles.imageContainer, {
                    [styles.compactImageContainer]: props.size === 'compact',
                    [styles.skeletonWithAspectRatio]:
                        props.size === 'default' || props.size === 'large',
                })}
            >
                <Skeleton containerClassName={styles.skeleton} />
            </div>
        </TableColumnContainer>
    );
}

import styles from './genre-badge-column.module.css';

import {
    ColumnNullFallback,
    ColumnSkeletonVariable,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import {
    GenreBadgeItems,
    useResolvedRowGenres,
} from '/@/renderer/components/item-list/shared/genre-column-shared';
import { Group } from '/@/shared/components/group/group';
import { Genre } from '/@/shared/types/domain-types';

export const GenreBadgeColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const { genres, rawRow } = useResolvedRowGenres({
        canonicalFilter: true,
        rawGenres: (rowItem as any)?.genres as Genre[] | null | undefined,
        rowItem,
    });

    if (Array.isArray(rawRow)) {
        return (
            <TableColumnContainer {...props}>
                <Group className={styles.group} wrap="wrap">
                    <GenreBadgeItems genres={genres} />
                </Group>
            </TableColumnContainer>
        );
    }

    if (rawRow === null) {
        return <ColumnNullFallback {...props} />;
    }

    return <ColumnSkeletonVariable {...props} />;
};

import clsx from 'clsx';

import styles from './genre-column.module.css';

import {
    ColumnNullFallback,
    ColumnSkeletonVariable,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import {
    GenreTextItems,
    useResolvedRowGenres,
} from '/@/renderer/components/item-list/shared/genre-column-shared';
import { Genre } from '/@/shared/types/domain-types';

export const GenreColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const { genres, rawRow } = useResolvedRowGenres({
        canonicalFilter: true,
        rawGenres: (rowItem as any)?.[props.columns[props.columnIndex].id] as
            Genre[] | null | undefined,
        rowItem,
    });

    if (Array.isArray(rawRow)) {
        return (
            <TableColumnContainer {...props}>
                <div
                    className={clsx(styles.genresContainer, {
                        [styles.compact]: props.size === 'compact',
                        [styles.large]: props.size === 'large',
                    })}
                >
                    <GenreTextItems genres={genres} />
                </div>
            </TableColumnContainer>
        );
    }

    if (rawRow === null) {
        return <ColumnNullFallback {...props} />;
    }

    return <ColumnSkeletonVariable {...props} />;
};

import clsx from 'clsx';
import { Fragment, useMemo } from 'react';
import { generatePath, Link } from 'react-router';

import styles from './genre-column.module.css';

import {
    ColumnNullFallback,
    ColumnSkeletonVariable,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { useSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { AppRoute } from '/@/renderer/router/routes';
import { Text } from '/@/shared/components/text/text';
import { Genre, LibraryItem, Song } from '/@/shared/types/domain-types';
import { filterCanonicalGenres } from '/@/shared/utils/canonical-genre';

const GenreColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const rawRow: Genre[] | null | undefined = (rowItem as any)?.[
        props.columns[props.columnIndex].id
    ];
    const isSongRow = Boolean(
        rowItem &&
        typeof rowItem === 'object' &&
        (!('_itemType' in rowItem) ||
            (rowItem as { _itemType?: LibraryItem })._itemType === LibraryItem.SONG),
    );
    const cachedGenres = useSongGenres(
        isSongRow && (!Array.isArray(rawRow) || rawRow.length === 0)
            ? (rowItem as Song)
            : undefined,
    );
    const row =
        Array.isArray(rawRow) && rawRow.length > 0
            ? rawRow
            : cachedGenres.length > 0
              ? cachedGenres
              : rawRow;

    const genres = useMemo(() => {
        return filterCanonicalGenres(row).map((genre) => {
            const genreId = genre.id?.trim();
            const path = genreId
                ? generatePath(AppRoute.LIBRARY_GENRES_DETAIL, {
                      genreId,
                  })
                : null;
            return { ...genre, path };
        });
    }, [row]);

    if (Array.isArray(row)) {
        return (
            <TableColumnContainer {...props}>
                <div
                    className={clsx(styles.genresContainer, {
                        [styles.compact]: props.size === 'compact',
                        [styles.large]: props.size === 'large',
                    })}
                >
                    {genres.map((genre, index) => (
                        <Fragment key={genre.id || `${genre.name}-${index}`}>
                            {genre.path ? (
                                <Text
                                    component={Link}
                                    isLink
                                    isMuted
                                    isNoSelect
                                    state={{ item: genre }}
                                    to={genre.path}
                                >
                                    {genre.name}
                                </Text>
                            ) : (
                                <Text component="span" isMuted isNoSelect>
                                    {genre.name}
                                </Text>
                            )}
                            {index < genres.length - 1 && ', '}
                        </Fragment>
                    ))}
                </div>
            </TableColumnContainer>
        );
    }

    if (row === null) {
        return <ColumnNullFallback {...props} />;
    }

    return <ColumnSkeletonVariable {...props} />;
};

export { GenreColumn };

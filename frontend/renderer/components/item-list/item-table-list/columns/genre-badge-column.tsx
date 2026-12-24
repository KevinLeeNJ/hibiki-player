import { useMemo } from 'react';
import { generatePath, Link } from 'react-router';

import styles from './genre-badge-column.module.css';

import {
    ColumnNullFallback,
    ColumnSkeletonVariable,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { useSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { AppRoute } from '/@/renderer/router/routes';
import { Badge } from '/@/shared/components/badge/badge';
import { Group } from '/@/shared/components/group/group';
import { Genre, LibraryItem, Song } from '/@/shared/types/domain-types';
import { filterCanonicalGenres } from '/@/shared/utils/canonical-genre';
import { stringToColor } from '/@/shared/utils/string-to-color';

const MAX_GENRES = 4;

const GenreBadgeColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const rawRow: Genre[] | null | undefined = (rowItem as any)?.genres;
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
            const { color, isLight } = stringToColor(genre.name);
            const genreId = genre.id?.trim();
            const path = genreId ? generatePath(AppRoute.LIBRARY_GENRES_DETAIL, { genreId }) : null;
            return { ...genre, color, isLight, path };
        });
    }, [row]);

    if (Array.isArray(row)) {
        return (
            <TableColumnContainer {...props}>
                <Group className={styles.group} wrap="wrap">
                    {genres.slice(0, MAX_GENRES).map((genre, index) =>
                        genre.path ? (
                            <Badge
                                component={Link}
                                key={genre.id || `${genre.name}-${index}`}
                                state={{ item: genre }}
                                style={{
                                    backgroundColor: genre.color,
                                    color: genre.isLight ? 'black' : 'white',
                                }}
                                to={genre.path}
                            >
                                {genre.name}
                            </Badge>
                        ) : (
                            <Badge
                                key={genre.id || `${genre.name}-${index}`}
                                style={{
                                    backgroundColor: genre.color,
                                    color: genre.isLight ? 'black' : 'white',
                                }}
                            >
                                {genre.name}
                            </Badge>
                        ),
                    )}
                </Group>
            </TableColumnContainer>
        );
    }

    if (row === null) {
        return <ColumnNullFallback {...props} />;
    }

    return <ColumnSkeletonVariable {...props} />;
};

export { GenreBadgeColumn };

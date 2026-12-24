import { Fragment, useMemo } from 'react';
import { generatePath, Link } from 'react-router';

import { useSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { AppRoute } from '/@/renderer/router/routes';
import { Badge } from '/@/shared/components/badge/badge';
import { Text } from '/@/shared/components/text/text';
import { Genre, LibraryItem, Song } from '/@/shared/types/domain-types';
import { filterCanonicalGenres } from '/@/shared/utils/canonical-genre';
import { stringToColor } from '/@/shared/utils/string-to-color';

export interface ResolvedGenre extends Genre {
    color: string;
    isLight: boolean;
    path: null | string;
}

const isSongLikeRow = (rowItem: unknown): rowItem is Song =>
    Boolean(
        rowItem &&
        typeof rowItem === 'object' &&
        (!('_itemType' in rowItem) ||
            (rowItem as { _itemType?: LibraryItem })._itemType === LibraryItem.SONG),
    );

export function useResolvedRowGenres({
    canonicalFilter = false,
    rawGenres,
    rowItem,
}: {
    canonicalFilter?: boolean;
    rawGenres: Genre[] | null | undefined;
    rowItem: unknown;
}) {
    const needsLookup = isSongLikeRow(rowItem) && (!Array.isArray(rawGenres) || !rawGenres.length);
    const cachedGenres = useSongGenres(needsLookup ? rowItem : undefined);
    const row =
        Array.isArray(rawGenres) && rawGenres.length > 0
            ? rawGenres
            : cachedGenres.length > 0
              ? cachedGenres
              : rawGenres;

    const genres = useMemo<ResolvedGenre[]>(() => {
        const list = canonicalFilter ? filterCanonicalGenres(row) : (row ?? []);
        return list.map((genre) => {
            const { color, isLight } = stringToColor(genre.name);
            const genreId = genre.id?.trim();
            const path = genreId ? generatePath(AppRoute.LIBRARY_GENRES_DETAIL, { genreId }) : null;
            return { ...genre, color, isLight, path };
        });
    }, [canonicalFilter, row]);

    return { genres, rawRow: row };
}

export const GenreBadgeItems = ({
    genres,
    maxGenres = 4,
}: {
    genres: ResolvedGenre[];
    maxGenres?: number;
}) => (
    <>
        {genres.slice(0, maxGenres).map((genre, index) => {
            const key = genre.id || `${genre.name}-${index}`;
            const style = {
                backgroundColor: genre.color,
                color: genre.isLight ? 'black' : 'white',
            };

            return genre.path ? (
                <Badge
                    component={Link}
                    key={key}
                    state={{ item: genre }}
                    style={style}
                    to={genre.path}
                >
                    {genre.name}
                </Badge>
            ) : (
                <Badge key={key} style={style}>
                    {genre.name}
                </Badge>
            );
        })}
    </>
);

export const GenreTextItems = ({
    enableLinks = true,
    genres,
    textProps,
}: {
    enableLinks?: boolean;
    genres: ResolvedGenre[];
    textProps?: { isMuted?: boolean; isNoSelect?: boolean; size?: 'sm' };
}) => (
    <>
        {genres.map((genre, index) => (
            <Fragment key={genre.id || `${genre.name}-${index}`}>
                {enableLinks && genre.path ? (
                    <Text
                        component={Link}
                        isLink
                        isMuted
                        isNoSelect
                        state={{ item: genre }}
                        to={genre.path}
                        {...textProps}
                    >
                        {genre.name}
                    </Text>
                ) : (
                    <Text component="span" isMuted isNoSelect {...textProps}>
                        {genre.name}
                    </Text>
                )}
                {index < genres.length - 1 && ', '}
            </Fragment>
        ))}
    </>
);

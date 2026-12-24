import { Fragment } from 'react';
import { generatePath, Link } from 'react-router';

import { ItemDetailListCellProps } from '/@/renderer/components/item-list/item-detail-list/columns/types';
import { useSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { AppRoute } from '/@/renderer/router/routes';
import { Text } from '/@/shared/components/text/text';

const TEXT_PROPS = { isMuted: true, isNoSelect: true, size: 'sm' as const } as const;

export const GenreColumn = ({ isRowHovered, song }: ItemDetailListCellProps) => {
    const cachedGenres = useSongGenres(!song.genres?.length ? song : undefined);
    const genres = song.genres?.length ? song.genres : cachedGenres;
    if (!genres.length) {
        return <>&nbsp;</>;
    }

    return (
        <>
            {genres.map((genre, index) => {
                const genreId = genre.id?.trim();
                return (
                    <Fragment key={genre.id || `${genre.name}-${index}`}>
                        {isRowHovered && genreId ? (
                            <Text
                                component={Link}
                                isLink
                                state={{ item: genre }}
                                to={generatePath(AppRoute.LIBRARY_GENRES_DETAIL, {
                                    genreId,
                                })}
                                {...TEXT_PROPS}
                            >
                                {genre.name}
                            </Text>
                        ) : (
                            <Text component="span" {...TEXT_PROPS}>
                                {genre.name}
                            </Text>
                        )}
                        {index < genres.length - 1 && ', '}
                    </Fragment>
                );
            })}
        </>
    );
};

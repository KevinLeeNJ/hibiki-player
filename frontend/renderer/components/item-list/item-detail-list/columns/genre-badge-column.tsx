import { useMemo } from 'react';
import { generatePath, Link } from 'react-router';

import styles from './genre-badge-column.module.css';
import { ItemDetailListCellProps } from './types';

import { useSongGenres } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { AppRoute } from '/@/renderer/router/routes';
import { Badge } from '/@/shared/components/badge/badge';
import { Group } from '/@/shared/components/group/group';
import { stringToColor } from '/@/shared/utils/string-to-color';

const MAX_GENRES = 4;

export const GenreBadgeColumn = ({ song }: ItemDetailListCellProps) => {
    const cachedGenres = useSongGenres(!song.genres?.length ? song : undefined);
    const genres = song.genres?.length ? song.genres : cachedGenres;

    const genresWithStyle = useMemo(() => {
        if (!genres.length) {
            return [];
        }
        return genres.slice(0, MAX_GENRES).map((genre) => {
            const { color, isLight } = stringToColor(genre.name);
            const genreId = genre.id?.trim();
            const path = genreId ? generatePath(AppRoute.LIBRARY_GENRES_DETAIL, { genreId }) : null;
            return { ...genre, color, isLight, path };
        });
    }, [genres]);

    if (!genresWithStyle.length) {
        return <>&nbsp;</>;
    }

    return (
        <Group className={styles.group} wrap="nowrap">
            {genresWithStyle.map((genre, index) =>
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
    );
};

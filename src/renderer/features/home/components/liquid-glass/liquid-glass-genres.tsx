import type { CSSProperties, MouseEvent } from 'react';

import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import shuffle from 'lodash/shuffle';
import { Suspense, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import styles from './liquid-glass.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { genresQueries } from '/@/renderer/features/genres/api/genres-api';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer, useCurrentServerId } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Genre, GenreListSort, Played, SortOrder } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';
import { stringToColor } from '/@/shared/utils/string-to-color';

const MAX_VISIBLE_GENRES = 14;

const LiquidGlassGenresInner = () => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const queryClient = useQueryClient();
    const player = usePlayer();

    const genresQuery = useSuspenseQuery({
        ...genresQueries.list({
            query: {
                limit: -1,
                sortBy: GenreListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: server?.id,
        }),
    });

    const visibleGenres = useMemo(() => {
        const items = genresQuery.data?.items || [];
        return shuffle(items)
            .slice(0, MAX_VISIBLE_GENRES)
            .map((genre: Genre) => ({
                ...genre,
                color: stringToColor(genre.name).color,
                path: generatePath(AppRoute.LIBRARY_GENRES_DETAIL, { genreId: genre.id }),
            }));
    }, [genresQuery.data]);

    const handlePlayGenre = useCallback(
        async (event: MouseEvent<HTMLButtonElement>, genre: Genre) => {
            event.preventDefault();
            event.stopPropagation();
            if (!serverId) return;

            const data = await queryClient.fetchQuery({
                gcTime: 0,
                queryFn: () =>
                    api.controller.getRandomSongList({
                        apiClientProps: { serverId },
                        query: {
                            genre: { id: genre.id, name: genre.name },
                            limit: 100,
                            played: Played.All,
                        },
                    }),
                queryKey: queryKeys.player.fetch(),
                staleTime: 0,
            });

            player.addToQueueByData(data?.items || [], Play.NOW);
        },
        [player, queryClient, serverId],
    );

    if (visibleGenres.length === 0) {
        return null;
    }

    return (
        <section className={clsx(styles.glassIsland, styles.sectionIsland)}>
            <div className={styles.sectionHeader}>
                <h2 className={styles.sectionTitle}>{t('entity.genre', { count: 2 })}</h2>
                <Link className={styles.glassPill} to={AppRoute.LIBRARY_GENRES}>
                    <span>{t('action.viewMore')}</span>
                </Link>
            </div>

            <div className={styles.genreCloud}>
                {visibleGenres.map((genre) => (
                    <Link
                        className={styles.genrePill}
                        key={genre.id}
                        state={{ item: genre }}
                        style={{ '--genre-tint': genre.color } as CSSProperties}
                        to={genre.path}
                    >
                        <span className={styles.genreDot} />
                        <span className={styles.genreName}>{genre.name}</span>
                        <button
                            aria-label={`Play ${genre.name}`}
                            className={clsx(styles.glassOrb, styles.genrePlayOrb)}
                            onClick={(event) => void handlePlayGenre(event, genre)}
                            type="button"
                        >
                            <Icon icon="mediaPlay" size="xs" />
                        </button>
                    </Link>
                ))}
            </div>
        </section>
    );
};

export const LiquidGlassGenres = () => (
    <Suspense fallback={null}>
        <LiquidGlassGenresInner />
    </Suspense>
);

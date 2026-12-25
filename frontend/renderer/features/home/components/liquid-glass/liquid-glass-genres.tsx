import type { CSSProperties, MouseEvent } from 'react';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import shuffle from 'lodash/shuffle';
import { Suspense, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import styles from './liquid-glass.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useLibraryClassificationCount } from '/@/renderer/features/recommendation/classification-store';
import {
    getRecommendationGenres,
    recommendSongs,
} from '/@/renderer/features/recommendation/recommendation-client';
import { useGenreLabel } from '/@/renderer/hooks/use-genre-label';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCurrentServer,
    useCurrentServerId,
    useLocalRecommendationSettings,
} from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Genre, Played, ServerType } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';
import { stringToColor } from '/@/shared/utils/string-to-color';

const MAX_VISIBLE_GENRES = 14;
const GENRE_PLAY_LIMIT = 50;

export function mergeCloudAndClapGenres(serverGenres: Genre[], clapGenres: Genre[]): Genre[] {
    const byName = new Map<string, Genre>();
    for (const genre of serverGenres ?? []) {
        const key = (genre?.name ?? '').trim().toLowerCase();
        if (key && !byName.has(key)) byName.set(key, genre);
    }
    for (const clapGenre of clapGenres ?? []) {
        const key = (clapGenre?.name ?? '').trim().toLowerCase();
        if (!key) continue;
        const existing = byName.get(key);
        if (!existing) {
            byName.set(key, clapGenre);
            continue;
        }
        const existingCount = existing.songCount ?? 0;
        const clapCount = clapGenre.songCount ?? 0;
        if (clapCount > existingCount) {
            byName.set(key, {
                ...clapGenre,
                albumCount: Math.max(existing.albumCount ?? 0, clapGenre.albumCount ?? 0) || null,
            });
        }
    }
    return [...byName.values()];
}

const LiquidGlassGenresInner = () => {
    const { t } = useTranslation();
    const formatGenre = useGenreLabel();
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const { enabled: localRecEnabled } = useLocalRecommendationSettings();
    const queryClient = useQueryClient();
    const player = usePlayer();
    const isLocal = server?.type === ServerType.LOCAL;
    const isCloudWithRec = Boolean(server && !isLocal && localRecEnabled);
    const classificationCount = useLibraryClassificationCount(serverId);

    const recommendedGenresQuery = useQuery({
        enabled: Boolean(serverId),
        queryFn: () => getRecommendationGenres(serverId, server?.type ?? ServerType.LOCAL),
        queryKey: ['recommendation', 'genres', serverId, server?.type, classificationCount],
        staleTime: 1000 * 30,
    });

    const visibleGenres = useMemo(() => {
        // 100% classification-driven genres (no fallback to raw server tags).
        const items = recommendedGenresQuery.data || [];
        return shuffle(items.filter((genre) => Boolean(genre?.id && genre?.name?.trim())))
            .slice(0, MAX_VISIBLE_GENRES)
            .map((genre: Genre) => ({
                ...genre,
                color: stringToColor(genre.id).color,
                name: formatGenre(genre.id),
                path: generatePath(AppRoute.LIBRARY_GENRES_DETAIL, { genreId: genre.id }),
            }));
    }, [formatGenre, recommendedGenresQuery.data]);

    const handlePlayGenre = useCallback(
        async (event: MouseEvent<HTMLButtonElement>, genre: Genre) => {
            event.preventDefault();
            event.stopPropagation();
            if (!serverId) return;

            if (isLocal || isCloudWithRec) {
                const songs = await recommendSongs({
                    genreFilter: [genre.id],
                    limit: GENRE_PLAY_LIMIT,
                    onlySimilar: false,
                    profile: 'related',
                    queryClient,
                    serverId,
                    serverType: server?.type ?? ServerType.LOCAL,
                });
                player.addToQueueByData(songs, Play.NOW);
                return;
            }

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
        [isCloudWithRec, isLocal, player, queryClient, server?.type, serverId],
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

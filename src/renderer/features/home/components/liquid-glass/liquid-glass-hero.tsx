import { useSuspenseInfiniteQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import styles from './liquid-glass.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage, useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { PlayTooltip } from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { useFastAverageColor } from '/@/renderer/hooks';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import {
    Album,
    AlbumListResponse,
    AlbumListSort,
    LibraryItem,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

interface LiquidGlassHeroProps {
    onActiveImageChange?: (imageId: null | string) => void;
}

const HERO_ITEM_LIMIT = 12;

const HeroSpotlightContent = ({ onActiveImageChange }: LiquidGlassHeroProps) => {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const { addToQueueByFetch } = usePlayer();
    const [activeIndex, setActiveIndex] = useState(0);

    const { data, fetchNextPage, hasNextPage, isFetchingNextPage } =
        useSuspenseInfiniteQuery<AlbumListResponse>({
            gcTime: 1000 * 60 * 30,
            getNextPageParam: (lastPage, _allPages, lastPageParam) => {
                if (lastPage.items.length < HERO_ITEM_LIMIT) {
                    return undefined;
                }
                return String(Number(lastPageParam) + HERO_ITEM_LIMIT);
            },
            initialPageParam: '0',
            queryFn: ({ pageParam, signal }) =>
                api.controller.getAlbumList({
                    apiClientProps: { serverId, signal },
                    query: {
                        limit: HERO_ITEM_LIMIT,
                        sortBy: AlbumListSort.RANDOM,
                        sortOrder: SortOrder.DESC,
                        startIndex: Number(pageParam),
                    },
                }),
            queryKey: queryKeys.albums.infiniteList(serverId, {
                sortBy: AlbumListSort.RANDOM,
                sortOrder: SortOrder.DESC,
            }),
            staleTime: 1000 * 60 * 5,
        });

    const albums = useMemo(() => {
        const seen = new Map<string, Album>();
        for (const page of data.pages) {
            for (const album of page.items) {
                if (album.imageId && !seen.has(album.id)) {
                    seen.set(album.id, album);
                }
            }
        }
        return Array.from(seen.values());
    }, [data.pages]);

    const safeIndex = albums.length > 0 ? activeIndex % albums.length : 0;
    const activeAlbum = albums[safeIndex];

    useEffect(() => {
        onActiveImageChange?.(activeAlbum?.imageId || null);
    }, [activeAlbum?.imageId, onActiveImageChange]);

    useEffect(() => {
        if (
            albums.length > 0 &&
            albums.length - safeIndex < 3 &&
            hasNextPage &&
            !isFetchingNextPage
        ) {
            void fetchNextPage();
        }
    }, [albums.length, safeIndex, hasNextPage, isFetchingNextPage, fetchNextPage]);

    const imageUrl = useItemImageUrl({
        id: activeAlbum?.imageId || undefined,
        itemType: LibraryItem.ALBUM,
        type: 'itemCard',
    });

    const { background: accentColor } = useFastAverageColor({
        algorithm: 'dominant',
        default: '#38bdf8',
        src: imageUrl || null,
        srcLoaded: Boolean(imageUrl),
    });

    const handlePlay = useCallback(
        (type: Play) => {
            if (!serverId || !activeAlbum) return;
            addToQueueByFetch(serverId, [activeAlbum.id], LibraryItem.ALBUM, type);
        },
        [activeAlbum, addToQueueByFetch, serverId],
    );

    const heroPlayNow = usePlayButtonClick({
        onClick: () => handlePlay(Play.NOW),
        onLongPress: () => handlePlay(Play.SHUFFLE),
    });

    const heroPlayNext = usePlayButtonClick({
        onClick: () => handlePlay(Play.NEXT),
        onLongPress: () => handlePlay(Play.NEXT_SHUFFLE),
    });

    const handlePrev = useCallback(() => {
        if (albums.length <= 1) return;
        setActiveIndex((prev) => (prev - 1 + albums.length) % albums.length);
    }, [albums.length]);

    const handleNext = useCallback(() => {
        if (albums.length <= 1) return;
        setActiveIndex((prev) => (prev + 1) % albums.length);
    }, [albums.length]);

    if (!activeAlbum) {
        return null;
    }

    const albumPath = generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: activeAlbum.id });
    const dotCount = Math.min(albums.length, 8);
    const pillAccent = accentColor || '#38bdf8';

    return (
        <section
            aria-label={activeAlbum.name}
            className={clsx(styles.glassIsland, styles.heroIsland)}
        >
            <AnimatePresence initial={false} mode="wait">
                <motion.div
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    className={styles.heroInner}
                    exit={{ opacity: 0, scale: 0.985, y: -6 }}
                    initial={{ opacity: 0, scale: 0.985, y: 8 }}
                    key={activeAlbum.id}
                    transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                >
                    <div className={styles.heroArtworkWrap}>
                        <div
                            className={styles.heroArtworkGlow}
                            style={{ background: pillAccent }}
                        />
                        <Link
                            className={styles.heroArtworkFrame}
                            state={{ item: activeAlbum }}
                            to={albumPath}
                        >
                            <ItemImage
                                blurHash={activeAlbum.blurHash}
                                className={styles.heroArtworkImg}
                                containerClassName={styles.heroArtworkContainer}
                                dominantColor={activeAlbum.dominantColor}
                                enableDebounce={false}
                                enableViewport={false}
                                fetchPriority="high"
                                id={activeAlbum.imageId}
                                itemType={LibraryItem.ALBUM}
                                thumbHash={activeAlbum.thumbHash}
                                type="itemCard"
                            />
                        </Link>
                    </div>

                    <div className={styles.heroMeta}>
                        <div className={styles.heroChips}>
                            <span className={styles.heroChip}>
                                <Icon icon="album" size="xs" />
                                <span>{t('page.home.explore')}</span>
                            </span>
                            {activeAlbum.releaseYear && (
                                <span className={styles.heroChip}>{activeAlbum.releaseYear}</span>
                            )}
                            {activeAlbum.genres?.slice(0, 2).map((genre) => (
                                <span className={styles.heroChip} key={genre.id}>
                                    {genre.name}
                                </span>
                            ))}
                        </div>

                        <Link
                            className={styles.heroTitleLink}
                            state={{ item: activeAlbum }}
                            to={albumPath}
                        >
                            <h2 className={styles.heroTitle}>{activeAlbum.name}</h2>
                        </Link>

                        {activeAlbum.albumArtistName && (
                            <p className={styles.heroArtist}>{activeAlbum.albumArtistName}</p>
                        )}

                        <div className={styles.heroActions}>
                            <PlayTooltip type={Play.NOW}>
                                <button
                                    className={clsx(styles.glassOrb, styles.heroPlayPrimary)}
                                    type="button"
                                    {...heroPlayNow.handlers}
                                    {...heroPlayNow.props}
                                >
                                    <Icon icon="mediaPlay" size="sm" />
                                    <span>{t('player.play', { postProcess: 'sentenceCase' })}</span>
                                </button>
                            </PlayTooltip>

                            <PlayTooltip type={Play.NEXT}>
                                <button
                                    className={styles.glassPill}
                                    type="button"
                                    {...heroPlayNext.handlers}
                                    {...heroPlayNext.props}
                                >
                                    <Icon icon="mediaPlayNext" size="sm" />
                                    <span>
                                        {t('player.addNext', { postProcess: 'sentenceCase' })}
                                    </span>
                                </button>
                            </PlayTooltip>

                            <Link
                                className={styles.glassPill}
                                state={{ item: activeAlbum }}
                                to={albumPath}
                            >
                                <Icon icon="externalLink" size="sm" />
                                <span>{t('action.viewMore', { postProcess: 'sentenceCase' })}</span>
                            </Link>
                        </div>
                    </div>
                </motion.div>
            </AnimatePresence>

            {albums.length > 1 && (
                <div className={styles.heroNavBar}>
                    <div className={styles.heroDots}>
                        {Array.from({ length: dotCount }).map((_, idx) => (
                            <button
                                aria-label={`Slide ${idx + 1}`}
                                className={clsx(
                                    styles.heroDot,
                                    safeIndex % dotCount === idx && styles.heroDotActive,
                                )}
                                key={`hero-dot-${idx}`}
                                onClick={() => setActiveIndex(idx)}
                                type="button"
                            />
                        ))}
                    </div>

                    <div className={styles.heroArrows}>
                        <button
                            aria-label="Previous featured album"
                            className={clsx(styles.glassOrb, styles.heroArrowBtn)}
                            onClick={handlePrev}
                            type="button"
                        >
                            <Icon icon="arrowLeftS" size="md" />
                        </button>
                        <button
                            aria-label="Next featured album"
                            className={clsx(styles.glassOrb, styles.heroArrowBtn)}
                            onClick={handleNext}
                            type="button"
                        >
                            <Icon icon="arrowRightS" size="md" />
                        </button>
                    </div>
                </div>
            )}
        </section>
    );
};

export const LiquidGlassHero = (props: LiquidGlassHeroProps) => {
    return (
        <Suspense
            fallback={
                <div className={clsx(styles.glassIsland, styles.heroIsland)}>
                    <div className={styles.skeletonCard} style={{ height: 228, width: '100%' }} />
                </div>
            }
        >
            <HeroSpotlightContent {...props} />
        </Suspense>
    );
};

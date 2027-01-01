import { useQuery, useSuspenseInfiniteQuery, useSuspenseQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import styles from './liquid-glass.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { recommendAlbums } from '/@/renderer/features/recommendation/recommendation-client';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { useStreamingAuthStatuses } from '/@/renderer/features/settings/components/general/streaming-accounts-settings';
import { PlayTooltip } from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer, useCurrentServerId } from '/@/renderer/store';
import { StreamingAccountPlatform, StreamingTrack } from '/@/shared/backend/streaming';
import { Icon } from '/@/shared/components/icon/icon';
import { BaseImage } from '/@/shared/components/image/image';
import {
    Album,
    AlbumListResponse,
    AlbumListSort,
    LibraryItem,
    ServerType,
    Song,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

interface LiquidGlassHeroProps {
    onActiveImageChange?: (imageId: null | string) => void;
}

const HERO_ITEM_LIMIT = 12;
const DAILY_HERO_LIMIT = 6;
const DAILY_PLATFORMS: readonly StreamingAccountPlatform[] = ['wy', 'tx', 'kg'];

type HeroItem =
    | { album: Album; key: string; kind: 'album' }
    | { key: string; kind: 'track'; platform: StreamingAccountPlatform; song: Song };

interface HeroSpotlightViewProps {
    albums: Album[];
    onActiveImageChange?: (imageId: null | string) => void;
    onNearEnd?: (safeIndex: number) => void;
    serverId: string;
}

const dedupeCoverAlbums = (items: Album[]): Album[] => {
    const seen = new Map<string, Album>();
    for (const album of items) {
        if (album.imageId && !seen.has(album.id)) {
            seen.set(album.id, album);
        }
    }
    return Array.from(seen.values());
};

const useDailyHeroItems = (): Extract<HeroItem, { kind: 'track' }>[] => {
    const bridge = getDesktopBridge();
    const streaming = bridge?.hostBridge?.streaming;
    const { data: auth } = useStreamingAuthStatuses();
    const loggedIn = DAILY_PLATFORMS.filter((p) => auth?.[p]?.loggedIn);
    const { data } = useQuery<StreamingTrack[]>({
        enabled: Boolean(streaming && loggedIn.length > 0),
        queryFn: async () =>
            (await streaming?.dailyRecommend(loggedIn))?.items?.slice(0, DAILY_HERO_LIMIT) ?? [],
        queryKey: ['streaming', 'dailyRecommend', loggedIn.join(',')],
        staleTime: 1000 * 60 * 15,
    });
    return useMemo(
        () =>
            (data ?? []).map((track) => {
                const song = streamingTrackToSong(track);
                const imageUrl = track.coverUrl
                    ? buildLocalCoverCacheUrl(
                          track.coverUrl,
                          `stream:${track.platform}:${track.id}`,
                          bridge?.runtimeInfo,
                          'normal',
                      )
                    : song.imageUrl;
                return {
                    key: `daily:${track.platform}:${track.id}`,
                    kind: 'track' as const,
                    platform: track.platform as StreamingAccountPlatform,
                    song: { ...song, imageUrl },
                };
            }),
        [bridge?.runtimeInfo, data],
    );
};

const interleaveHeroItems = (
    albums: Album[],
    dailyTracks: Extract<HeroItem, { kind: 'track' }>[],
): HeroItem[] => {
    const out: HeroItem[] = [];
    const maxLen = Math.max(albums.length, dailyTracks.length);
    for (let i = 0; i < maxLen; i += 1) {
        if (i < dailyTracks.length) out.push(dailyTracks[i]);
        if (i < albums.length) out.push({ album: albums[i], key: albums[i].id, kind: 'album' });
    }
    return out;
};

const HeroSpotlightView = ({
    albums,
    onActiveImageChange,
    onNearEnd,
    serverId,
}: HeroSpotlightViewProps) => {
    const { t } = useTranslation();
    const { addToQueueByData, addToQueueByFetch } = usePlayer();
    const dailyItems = useDailyHeroItems();
    const items = useMemo(() => interleaveHeroItems(albums, dailyItems), [albums, dailyItems]);
    const [activeIndex, setActiveIndex] = useState(0);

    const safeIndex = items.length > 0 ? activeIndex % items.length : 0;
    const activeItem = items[safeIndex];
    const activeAlbum = activeItem?.kind === 'album' ? activeItem.album : undefined;

    useEffect(() => {
        onActiveImageChange?.(activeAlbum?.imageId || null);
    }, [activeAlbum?.imageId, onActiveImageChange]);

    useEffect(() => {
        if (items.length > 0 && items.length - safeIndex < 3) {
            onNearEnd?.(safeIndex);
        }
    }, [items.length, onNearEnd, safeIndex]);

    const handlePlay = useCallback(
        (type: Play) => {
            if (!activeItem) return;
            if (activeItem.kind === 'track') {
                addToQueueByData([activeItem.song], type);
                return;
            }
            if (!serverId) return;
            addToQueueByFetch(serverId, [activeItem.album.id], LibraryItem.ALBUM, type);
        },
        [activeItem, addToQueueByData, addToQueueByFetch, serverId],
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
        if (items.length <= 1) return;
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    }, [items.length]);

    const handleNext = useCallback(() => {
        if (items.length <= 1) return;
        setActiveIndex((prev) => (prev + 1) % items.length);
    }, [items.length]);

    if (!activeItem) return null;

    const title = activeItem.kind === 'album' ? activeItem.album.name : activeItem.song.name;
    const subtitle =
        activeItem.kind === 'album' ? activeItem.album.albumArtistName : activeItem.song.artistName;
    const albumPath = activeAlbum
        ? generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: activeAlbum.id })
        : '';
    const dotCount = Math.min(items.length, 8);

    return (
        <section aria-label={title} className={clsx(styles.glassIsland, styles.heroIsland)}>
            <AnimatePresence initial={false} mode="wait">
                <motion.div
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    className={styles.heroInner}
                    exit={{ opacity: 0, scale: 0.985, y: -6 }}
                    initial={{ opacity: 0, scale: 0.985, y: 8 }}
                    key={activeItem.key}
                    transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                >
                    <div className={styles.heroArtworkWrap}>
                        {activeAlbum ? (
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
                        ) : (
                            <div className={styles.heroArtworkFrame}>
                                <div className={styles.heroArtworkContainer}>
                                    <BaseImage
                                        className={styles.heroArtworkImg}
                                        enableViewport={false}
                                        src={
                                            activeItem.kind === 'track'
                                                ? (activeItem.song.imageUrl ?? undefined)
                                                : undefined
                                        }
                                        unloaderIcon="track"
                                    />
                                </div>
                            </div>
                        )}
                    </div>

                    <div className={styles.heroMeta}>
                        <div className={styles.heroChips}>
                            {activeItem.kind === 'track' ? (
                                <span className={styles.heroChip}>
                                    <Icon icon="radio" size="xs" />
                                    <span>
                                        {t('page.home.dailyRecommend', {
                                            platform: t(
                                                `setting.onlineSearch.platforms.${activeItem.platform}`,
                                            ),
                                        })}
                                    </span>
                                </span>
                            ) : (
                                <>
                                    <span className={styles.heroChip}>
                                        <Icon icon="album" size="xs" />
                                        <span>{t('page.home.explore')}</span>
                                    </span>
                                    {activeItem.album.releaseYear && (
                                        <span className={styles.heroChip}>
                                            {activeItem.album.releaseYear}
                                        </span>
                                    )}
                                    {activeItem.album.genres?.slice(0, 2).map((genre) => (
                                        <span className={styles.heroChip} key={genre.id}>
                                            {genre.name}
                                        </span>
                                    ))}
                                </>
                            )}
                        </div>

                        {activeAlbum ? (
                            <Link
                                className={styles.heroTitleLink}
                                state={{ item: activeAlbum }}
                                to={albumPath}
                            >
                                <h2 className={styles.heroTitle}>{title}</h2>
                            </Link>
                        ) : (
                            <h2 className={styles.heroTitle}>{title}</h2>
                        )}

                        {subtitle && <p className={styles.heroArtist}>{subtitle}</p>}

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

                            {activeAlbum && (
                                <Link
                                    className={styles.glassPill}
                                    state={{ item: activeAlbum }}
                                    to={albumPath}
                                >
                                    <Icon icon="externalLink" size="sm" />
                                    <span>
                                        {t('action.viewMore', { postProcess: 'sentenceCase' })}
                                    </span>
                                </Link>
                            )}
                        </div>
                    </div>
                </motion.div>
            </AnimatePresence>

            {items.length > 1 && (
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

const LocalHeroSpotlight = ({ onActiveImageChange }: LiquidGlassHeroProps) => {
    const serverId = useCurrentServerId();
    const { data } = useSuspenseQuery<Album[]>({
        gcTime: 1000 * 60 * 30,
        queryFn: ({ signal }) =>
            recommendAlbums({
                limit: HERO_ITEM_LIMIT,
                profile: 'home_hero',
                serverId,
                serverType: ServerType.LOCAL,
                signal,
            }),
        queryKey: ['recommendation', 'home_hero', serverId, HERO_ITEM_LIMIT],
        staleTime: 1000 * 60 * 5,
    });

    const albums = useMemo(() => dedupeCoverAlbums(data), [data]);
    return (
        <HeroSpotlightView
            albums={albums}
            onActiveImageChange={onActiveImageChange}
            serverId={serverId}
        />
    );
};

const RemoteHeroSpotlight = ({ onActiveImageChange }: LiquidGlassHeroProps) => {
    const serverId = useCurrentServerId();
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

    const albums = useMemo(
        () => dedupeCoverAlbums(data.pages.flatMap((page) => page.items)),
        [data.pages],
    );

    const handleNearEnd = useCallback(() => {
        if (hasNextPage && !isFetchingNextPage) {
            void fetchNextPage();
        }
    }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

    return (
        <HeroSpotlightView
            albums={albums}
            onActiveImageChange={onActiveImageChange}
            onNearEnd={handleNearEnd}
            serverId={serverId}
        />
    );
};

const HeroSpotlightContent = (props: LiquidGlassHeroProps) => {
    const server = useCurrentServer();
    if (server?.type === ServerType.LOCAL) {
        return <LocalHeroSpotlight {...props} />;
    }
    return <RemoteHeroSpotlight {...props} />;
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

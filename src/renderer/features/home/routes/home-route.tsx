import clsx from 'clsx';
import { Suspense, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import {
    LiquidGlassAlbumShelf,
    LiquidGlassPlaylistShelf,
    LiquidGlassSongShelf,
} from '/@/renderer/features/home/components/liquid-glass/liquid-glass-carousel';
import { LiquidGlassGenres } from '/@/renderer/features/home/components/liquid-glass/liquid-glass-genres';
import { LiquidGlassHeader } from '/@/renderer/features/home/components/liquid-glass/liquid-glass-header';
import { LiquidGlassHero } from '/@/renderer/features/home/components/liquid-glass/liquid-glass-hero';
import styles from '/@/renderer/features/home/components/liquid-glass/liquid-glass.module.css';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import {
    HomeItem,
    useCurrentServer,
    useHomeFeature,
    useHomeItems,
    useWindowSettings,
} from '/@/renderer/store';
import { useAmbientBackdropStore } from '/@/renderer/store/ambient-backdrop.store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import {
    AlbumListSort,
    LibraryItem,
    ServerType,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Platform } from '/@/shared/types/types';

const HomeRoute = () => {
    const { t } = useTranslation();
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const server = useCurrentServer();
    const { windowBarStyle } = useWindowSettings();
    const homeFeature = useHomeFeature();
    const homeItems = useHomeItems();
    const setFallbackImageId = useAmbientBackdropStore((state) => state.setFallbackImageId);

    useEffect(() => {
        if (!document.documentElement.dataset.liquidGlassHome) {
            document.documentElement.dataset.liquidGlassHome = 'true';
        }
    }, []);

    const handleHeroImageChange = useCallback(
        (imageId: null | string) => {
            setFallbackImageId(imageId);
        },
        [setFallbackImageId],
    );

    const isJellyfin = server?.type === ServerType.JELLYFIN;

    const carousels = {
        [HomeItem.MOST_PLAYED]: {
            enableRefresh: true,
            itemType: isJellyfin ? LibraryItem.SONG : LibraryItem.ALBUM,
            sortBy: isJellyfin ? SongListSort.PLAY_COUNT : AlbumListSort.PLAY_COUNT,
            sortOrder: SortOrder.DESC,
            title: t('page.home.mostPlayed'),
        },
        [HomeItem.PLAYLISTS]: {
            enableRefresh: true,
            title: t('page.home.playlists'),
        },
        [HomeItem.RANDOM]: {
            enableRefresh: true,
            itemType: LibraryItem.ALBUM,
            sortBy: AlbumListSort.RANDOM,
            sortOrder: SortOrder.ASC,
            title: t('page.home.explore'),
        },
        [HomeItem.RECENTLY_ADDED]: {
            enableRefresh: true,
            itemType: LibraryItem.ALBUM,
            sortBy: AlbumListSort.RECENTLY_ADDED,
            sortOrder: SortOrder.DESC,
            title: t('page.home.newlyAdded'),
        },
        [HomeItem.RECENTLY_PLAYED]: {
            enableRefresh: true,
            itemType: isJellyfin ? LibraryItem.SONG : LibraryItem.ALBUM,
            sortBy: isJellyfin ? SongListSort.RECENTLY_PLAYED : AlbumListSort.RECENTLY_PLAYED,
            sortOrder: SortOrder.DESC,
            title: t('page.home.recentlyPlayed'),
        },
        [HomeItem.RECENTLY_RELEASED]: {
            enableRefresh: true,
            itemType: LibraryItem.ALBUM,
            sortBy: AlbumListSort.RELEASE_DATE,
            sortOrder: SortOrder.DESC,
            title: t('page.home.recentlyReleased'),
        },
    };

    const sortedItems = homeItems.filter((item) => !item.disabled);

    return (
        <AnimatedPage>
            <NativeScrollArea
                pageHeaderProps={{
                    backgroundColor: 'transparent',
                    children: <LiquidGlassHeader compact />,
                    offset: 96,
                }}
                ref={scrollAreaRef}
            >
                <div className={styles.pageRoot}>
                    <div
                        className={clsx(
                            styles.contentWrap,
                            windowBarStyle === Platform.WEB
                                ? styles.contentWrapWeb
                                : styles.contentWrapDesktop,
                        )}
                    >
                        <LiquidGlassHeader />

                        {homeFeature && (
                            <LiquidGlassHero onActiveImageChange={handleHeroImageChange} />
                        )}

                        {sortedItems.map((item) => {
                            if (item.id === HomeItem.GENRES) {
                                return <LiquidGlassGenres key="featured-genres" />;
                            }

                            if (item.id === HomeItem.PLAYLISTS) {
                                return (
                                    <LiquidGlassPlaylistShelf
                                        enableRefresh={carousels[item.id].enableRefresh}
                                        key="home-playlists"
                                        title={t('page.home.playlists')}
                                    />
                                );
                            }

                            const carousel = carousels[item.id];
                            if (!carousel || !('itemType' in carousel)) {
                                return null;
                            }

                            if (carousel.itemType === LibraryItem.ALBUM) {
                                return (
                                    <LiquidGlassAlbumShelf
                                        enableRefresh={carousel.enableRefresh}
                                        key={`carousel-${item.id}`}
                                        sortBy={carousel.sortBy as AlbumListSort}
                                        sortOrder={carousel.sortOrder}
                                        title={carousel.title}
                                        uniqueId={item.id}
                                    />
                                );
                            }

                            if (carousel.itemType === LibraryItem.SONG) {
                                return (
                                    <LiquidGlassSongShelf
                                        enableRefresh={carousel.enableRefresh}
                                        key={`carousel-${item.id}`}
                                        sortBy={carousel.sortBy as SongListSort}
                                        sortOrder={carousel.sortOrder}
                                        title={carousel.title}
                                        uniqueId={item.id}
                                    />
                                );
                            }

                            return null;
                        })}
                    </div>
                </div>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const HomeRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <Suspense fallback={<Spinner container />}>
                <HomeRoute />
            </Suspense>
        </PageErrorBoundary>
    );
};

export default HomeRouteWithBoundary;

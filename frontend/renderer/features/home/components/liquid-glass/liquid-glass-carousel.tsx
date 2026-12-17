import { useSuspenseQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Suspense, useCallback, useRef } from 'react';
import { generatePath, Link } from 'react-router';

import styles from './liquid-glass.module.css';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { PlayTooltip } from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import {
    Album,
    AlbumListSort,
    LibraryItem,
    Playlist,
    PlaylistListSort,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

interface LiquidGlassAlbumShelfProps {
    enableRefresh?: boolean;
    sortBy: AlbumListSort;
    sortOrder: SortOrder;
    title: string;
    uniqueId: string;
}

interface LiquidGlassPlaylistShelfProps {
    enableRefresh?: boolean;
    title: string;
}

interface LiquidGlassSongShelfProps {
    enableRefresh?: boolean;
    sortBy: SongListSort;
    sortOrder: SortOrder;
    title: string;
    uniqueId: string;
}

interface ShelfCardItem {
    id: string;
    imageId: null | string;
    itemType: LibraryItem;
    onLongPress?: () => void;
    onPlay: () => void;
    state?: { item: Album | Playlist | Song };
    subtitle: string;
    title: string;
    to?: string;
}

const SHELF_LIMIT = 18;

const ShelfCardPlayButton = ({ item }: { item: ShelfCardItem }) => {
    const { handlers, props } = usePlayButtonClick({
        onClick: () => item.onPlay(),
        onLongPress: () => (item.onLongPress ?? item.onPlay)(),
    });

    return (
        <PlayTooltip type={Play.NOW}>
            <button
                aria-label={`Play ${item.title}`}
                className={clsx(styles.glassOrb, styles.mediaCardPlay)}
                type="button"
                {...handlers}
                {...props}
            >
                <Icon icon="mediaPlay" size="md" />
            </button>
        </PlayTooltip>
    );
};

const GlassShelfLayout = ({
    enableRefresh,
    items,
    onRefresh,
    title,
}: {
    enableRefresh?: boolean;
    items: ShelfCardItem[];
    onRefresh: () => void;
    title: string;
}) => {
    const railRef = useRef<HTMLDivElement>(null);

    const scrollByAmount = useCallback((direction: -1 | 1) => {
        const rail = railRef.current;
        if (!rail) return;
        const delta = Math.max(rail.clientWidth * 0.72, 360) * direction;
        rail.scrollBy({ behavior: 'smooth', left: delta });
    }, []);

    if (items.length === 0) {
        return null;
    }

    return (
        <section className={clsx(styles.glassIsland, styles.sectionIsland)}>
            <div className={styles.sectionHeader}>
                <h2 className={styles.sectionTitle}>{title}</h2>
                <div className={styles.sectionControls}>
                    {enableRefresh && (
                        <button
                            aria-label={`Refresh ${title}`}
                            className={clsx(styles.glassOrb, styles.sectionIconBtn)}
                            onClick={onRefresh}
                            type="button"
                        >
                            <Icon icon="refresh" size="sm" />
                        </button>
                    )}
                    <button
                        aria-label={`Scroll ${title} left`}
                        className={clsx(styles.glassOrb, styles.sectionIconBtn)}
                        onClick={() => scrollByAmount(-1)}
                        type="button"
                    >
                        <Icon icon="arrowLeftS" size="md" />
                    </button>
                    <button
                        aria-label={`Scroll ${title} right`}
                        className={clsx(styles.glassOrb, styles.sectionIconBtn)}
                        onClick={() => scrollByAmount(1)}
                        type="button"
                    >
                        <Icon icon="arrowRightS" size="md" />
                    </button>
                </div>
            </div>

            <div className={styles.cardsRail} ref={railRef}>
                {items.map((item) => {
                    const cardInner = (
                        <>
                            <div className={styles.mediaCardArtWrap}>
                                <ItemImage
                                    className={styles.mediaCardArt}
                                    containerClassName={styles.mediaCardArtContainer}
                                    enableDebounce={false}
                                    enableViewport={false}
                                    id={item.imageId}
                                    itemType={item.itemType}
                                    type="itemCard"
                                />
                                <ShelfCardPlayButton item={item} />
                            </div>
                            <div className={styles.mediaCardMeta}>
                                <span className={styles.mediaCardTitle}>{item.title}</span>
                                <span className={styles.mediaCardSubtitle}>{item.subtitle}</span>
                            </div>
                        </>
                    );

                    if (item.to) {
                        return (
                            <Link
                                className={styles.mediaCard}
                                key={item.id}
                                state={item.state}
                                to={item.to}
                            >
                                {cardInner}
                            </Link>
                        );
                    }

                    return (
                        <div
                            className={styles.mediaCard}
                            key={item.id}
                            onClick={item.onPlay}
                            role="button"
                            tabIndex={0}
                        >
                            {cardInner}
                        </div>
                    );
                })}
            </div>
        </section>
    );
};

const ShelfSkeleton = ({ title }: { title: string }) => (
    <section className={clsx(styles.glassIsland, styles.sectionIsland)}>
        <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>{title}</h2>
        </div>
        <div className={styles.skeletonRail}>
            {Array.from({ length: 6 }).map((_, idx) => (
                <div className={styles.skeletonCard} key={`skeleton-${idx}`} />
            ))}
        </div>
    </section>
);

const AlbumShelfInner = ({
    enableRefresh,
    sortBy,
    sortOrder,
    title,
    uniqueId,
}: LiquidGlassAlbumShelfProps) => {
    const serverId = useCurrentServerId();
    const { addToQueueByFetch } = usePlayer();

    const { data, refetch } = useSuspenseQuery({
        gcTime: 1000 * 60 * 30,
        queryFn: ({ signal }) =>
            api.controller.getAlbumList({
                apiClientProps: { serverId, signal },
                query: { limit: SHELF_LIMIT, sortBy, sortOrder, startIndex: 0 },
            }),
        queryKey: ['home', 'liquid-glass', 'album', serverId, uniqueId, sortBy, sortOrder],
        staleTime: 1000 * 60 * 5,
    });

    const items: ShelfCardItem[] = (data?.items || []).map((album) => ({
        id: album.id,
        imageId: album.imageId,
        itemType: LibraryItem.ALBUM,
        onLongPress: () => {
            if (serverId) {
                addToQueueByFetch(serverId, [album.id], LibraryItem.ALBUM, Play.SHUFFLE);
            }
        },
        onPlay: () => {
            if (serverId) {
                addToQueueByFetch(serverId, [album.id], LibraryItem.ALBUM, Play.NOW);
            }
        },
        state: { item: album },
        subtitle: album.albumArtistName || String(album.releaseYear || ''),
        title: album.name,
        to: generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: album.id }),
    }));

    return (
        <GlassShelfLayout
            enableRefresh={enableRefresh}
            items={items}
            onRefresh={() => void refetch()}
            title={title}
        />
    );
};

export const LiquidGlassAlbumShelf = (props: LiquidGlassAlbumShelfProps) => (
    <Suspense fallback={<ShelfSkeleton title={props.title} />}>
        <AlbumShelfInner {...props} />
    </Suspense>
);

const SongShelfInner = ({
    enableRefresh,
    sortBy,
    sortOrder,
    title,
    uniqueId,
}: LiquidGlassSongShelfProps) => {
    const serverId = useCurrentServerId();
    const { addToQueueByData } = usePlayer();

    const { data, refetch } = useSuspenseQuery({
        gcTime: 1000 * 60 * 30,
        queryFn: ({ signal }) =>
            api.controller.getSongList({
                apiClientProps: { serverId, signal },
                query: { limit: SHELF_LIMIT, sortBy, sortOrder, startIndex: 0 },
            }),
        queryKey: ['home', 'liquid-glass', 'song', serverId, uniqueId, sortBy, sortOrder],
        staleTime: 1000 * 60 * 5,
    });

    const items: ShelfCardItem[] = (data?.items || []).map((song) => ({
        id: song.id,
        imageId: song.imageId,
        itemType: LibraryItem.SONG,
        onLongPress: () => addToQueueByData(data?.items || [song], Play.SHUFFLE, song.id),
        onPlay: () => addToQueueByData([song], Play.NOW),
        subtitle: song.artistName || song.album || '',
        title: song.name,
    }));

    return (
        <GlassShelfLayout
            enableRefresh={enableRefresh}
            items={items}
            onRefresh={() => void refetch()}
            title={title}
        />
    );
};

export const LiquidGlassSongShelf = (props: LiquidGlassSongShelfProps) => (
    <Suspense fallback={<ShelfSkeleton title={props.title} />}>
        <SongShelfInner {...props} />
    </Suspense>
);

const PlaylistShelfInner = ({ enableRefresh, title }: LiquidGlassPlaylistShelfProps) => {
    const serverId = useCurrentServerId();
    const { addToQueueByFetch } = usePlayer();

    const { data, refetch } = useSuspenseQuery({
        gcTime: 1000 * 60 * 30,
        queryFn: ({ signal }) =>
            api.controller.getPlaylistList({
                apiClientProps: { serverId, signal },
                query: {
                    limit: SHELF_LIMIT,
                    sortBy: PlaylistListSort.UPDATED_AT,
                    sortOrder: SortOrder.DESC,
                    startIndex: 0,
                },
            }),
        queryKey: queryKeys.playlists.list(serverId, {
            limit: SHELF_LIMIT,
            sortBy: PlaylistListSort.UPDATED_AT,
            sortOrder: SortOrder.DESC,
        }),
        staleTime: 1000 * 60 * 5,
    });

    const items: ShelfCardItem[] = (data?.items || []).map((playlist) => ({
        id: playlist.id,
        imageId: playlist.imageId,
        itemType: LibraryItem.PLAYLIST,
        onLongPress: () => {
            if (serverId) {
                addToQueueByFetch(serverId, [playlist.id], LibraryItem.PLAYLIST, Play.SHUFFLE);
            }
        },
        onPlay: () => {
            if (serverId) {
                addToQueueByFetch(serverId, [playlist.id], LibraryItem.PLAYLIST, Play.NOW);
            }
        },
        state: { item: playlist },
        subtitle: playlist.owner || `${playlist.songCount ?? 0}`,
        title: playlist.name,
        to: generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: playlist.id }),
    }));

    return (
        <GlassShelfLayout
            enableRefresh={enableRefresh}
            items={items}
            onRefresh={() => void refetch()}
            title={title}
        />
    );
};

export const LiquidGlassPlaylistShelf = (props: LiquidGlassPlaylistShelfProps) => (
    <Suspense fallback={<ShelfSkeleton title={props.title} />}>
        <PlaylistShelfInner {...props} />
    </Suspense>
);

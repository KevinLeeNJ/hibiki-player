import { useMemo } from 'react';
import { generatePath, useNavigate } from 'react-router';

import {
    GridCarousel,
    GridCarouselSkeletonFallback,
} from '/@/renderer/components/grid-carousel/grid-carousel-v2';
import { MemoizedItemCard } from '/@/renderer/components/item-card/item-card';
import { useDefaultItemListControls } from '/@/renderer/components/item-list/helpers/item-list-controls';
import { useGridRows } from '/@/renderer/components/item-list/helpers/use-grid-rows';
import { isOnlineArtistId } from '/@/renderer/features/artists/api/merge-streaming';
import { AppRoute } from '/@/renderer/router/routes';
import { AlbumArtist, LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

interface AlbumArtistGridCarouselProps {
    data: AlbumArtist[];
    excludeIds?: string[];
    isLoading?: boolean;
    rowCount?: number;
    title: React.ReactNode | string;
}

export function AlbumArtistGridCarousel(props: AlbumArtistGridCarouselProps) {
    const { data, excludeIds, isLoading = false, rowCount = 1, title } = props;
    const navigate = useNavigate();
    const rows = useGridRows(LibraryItem.ALBUM_ARTIST, ItemListKey.ALBUM_ARTIST);
    const controls = useDefaultItemListControls();

    const onlineControls = useMemo(
        () => ({
            ...controls,
            onClick: ({ item }: { item?: unknown }) => {
                const artist = item as AlbumArtist | undefined;
                if (!artist?.id) return;
                navigate(
                    generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                        albumArtistId: artist.id,
                    }),
                    { state: { item: artist } },
                );
            },
        }),
        [controls, navigate],
    );

    const cards = useMemo(() => {
        const filteredItems = excludeIds
            ? data.filter((albumArtist) => !excludeIds.includes(albumArtist.id))
            : data;

        return filteredItems.map((albumArtist: AlbumArtist) => {
            const isOnline = isOnlineArtistId(albumArtist.id);
            return {
                content: (
                    <MemoizedItemCard
                        controls={isOnline ? onlineControls : controls}
                        data={albumArtist}
                        enableDrag={!isOnline}
                        isRound
                        itemType={LibraryItem.ALBUM_ARTIST}
                        rows={rows}
                        type="poster"
                        withControls={!isOnline}
                    />
                ),
                id: albumArtist.id,
            };
        });
    }, [data, excludeIds, controls, onlineControls, rows]);

    if (isLoading) {
        return (
            <GridCarouselSkeletonFallback
                placeholderItemType={LibraryItem.ALBUM_ARTIST}
                placeholderRound
                placeholderRows={rows}
                rowCount={rowCount}
                title={title}
            />
        );
    }

    const handleNextPage = () => {};
    const handlePrevPage = () => {};

    if (cards.length === 0) {
        return null;
    }

    return (
        <GridCarousel
            cards={cards}
            onNextPage={handleNextPage}
            onPrevPage={handlePrevPage}
            rowCount={rowCount}
            title={title}
        />
    );
}

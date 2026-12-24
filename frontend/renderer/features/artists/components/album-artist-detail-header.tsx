import { UseQueryResult, UseSuspenseQueryResult } from '@tanstack/react-query';
import { forwardRef, Fragment, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { useArtistImage } from '../mutations/use-artist-image';
import styles from './album-artist-detail-header.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    getMusicStreamingPlatforms,
    isOnlineArtistId,
    mergeSongs,
    parseOnlineArtistId,
} from '/@/renderer/features/artists/api/merge-streaming';
import { getArtistAlbumsGrouped } from '/@/renderer/features/artists/hooks/use-artist-albums-grouped';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useEnrichedArtist } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    LibraryHeader,
    LibraryHeaderMenu,
} from '/@/renderer/features/shared/components/library-header';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { useSetRating } from '/@/renderer/features/shared/hooks/use-set-rating';
import {
    canFavoriteItem,
    canRateItem,
} from '/@/renderer/features/shared/utils/source-capabilities';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAppStore,
    useCurrentServer,
    useOnlineSearchSettings,
    useShowFavorites,
    useShowRatings,
} from '/@/renderer/store';
import { useArtistReleaseTypeItems, usePlayButtonBehavior } from '/@/renderer/store/settings.store';
import { formatDurationString } from '/@/renderer/utils';
import { hasFeature, SEPARATOR_STRING, sortAlbumList } from '/@/shared/api/utils';
import { SongAnchorHint } from '/@/shared/backend/streaming';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { FileButton } from '/@/shared/components/file-button/file-button';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import {
    AlbumArtistDetailResponse,
    AlbumListResponse,
    LibraryItem,
    Song,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { Play } from '/@/shared/types/types';

interface AlbumArtistDetailHeaderProps {
    albumsQuery: UseQueryResult<AlbumListResponse, Error>;
    detailQuery: UseSuspenseQueryResult<AlbumArtistDetailResponse, Error>;
    isOnline?: boolean;
    onlineTopSongs?: Song[];
    sampleSongs?: SongAnchorHint[];
    sampleSongsReady?: boolean;
}

function ArtistImageUploadOverlay({
    data,
    onUploadFile,
}: {
    data?: AlbumArtistDetailResponse;
    onUploadFile: (file: File) => Promise<void>;
}) {
    const deleteArtistImageMutation = useArtistImage();
    const server = useCurrentServer();

    if (!data) return null;
    if (!hasFeature(server, ServerFeature.ARTIST_IMAGE_UPLOAD)) return null;

    return (
        <Group gap="xs">
            <FileButton
                accept="image/*"
                onChange={async (file) => {
                    if (!file) return;
                    await onUploadFile(file);
                }}
            >
                {(props) => (
                    <ActionIcon
                        icon="uploadImage"
                        iconProps={{ size: 'lg' }}
                        radius="xl"
                        size="xs"
                        variant="default"
                        {...props}
                    />
                )}
            </FileButton>
            <ActionIcon
                disabled={!data?.uploadedImage}
                icon="delete"
                iconProps={{ size: 'lg' }}
                onClick={(e) => {
                    e.stopPropagation();
                    if (!data?._serverId) return;
                    deleteArtistImageMutation.mutate({
                        apiClientProps: {
                            serverId: data._serverId,
                        },
                        query: { id: data.id },
                    });
                }}
                radius="xl"
                size="xs"
                variant="default"
            />
        </Group>
    );
}

export const AlbumArtistDetailHeader = forwardRef<HTMLDivElement, AlbumArtistDetailHeaderProps>(
    (
        {
            albumsQuery,
            detailQuery,
            isOnline: isOnlineProp,
            onlineTopSongs,
            sampleSongs,
            sampleSongsReady = true,
        },
        ref,
    ) => {
        const { albumArtistId, artistId } = useParams() as {
            albumArtistId?: string;
            artistId?: string;
        };
        const routeId = (artistId || albumArtistId) as string;
        const isOnline = isOnlineProp ?? isOnlineArtistId(routeId);
        const server = useCurrentServer();
        const serverId = server?.id;
        const showRatings = useShowRatings();
        const showFavorites = useShowFavorites();
        const onlineSearch = useOnlineSearchSettings();
        const { t } = useTranslation();
        const enrichedArtist = useEnrichedArtist(
            detailQuery.data,
            false,
            sampleSongs,
            sampleSongsReady,
        );

        const albumCount = detailQuery.data?.albumCount;
        const songCount = detailQuery.data?.songCount;
        const duration = detailQuery.data?.duration;
        const durationEnabled = duration !== null && duration !== undefined;

        const metadataItems = [
            {
                enabled: albumCount !== null && albumCount !== undefined,
                id: 'albumCount',
                secondary: false,
                value: t('entity.albumWithCount', { count: albumCount || 0 }),
            },
            {
                enabled: songCount !== null && songCount !== undefined,
                id: 'songCount',
                secondary: false,
                value: t('entity.trackWithCount', { count: songCount || 0 }),
            },
            {
                enabled: durationEnabled,
                id: 'duration',
                secondary: true,
                value: durationEnabled && formatDurationString(duration),
            },
        ];

        const { addToQueueByData, addToQueueByFetch } = usePlayer();
        const playButtonBehavior = usePlayButtonBehavior();
        const setFavorite = useSetFavorite();
        const setRating = useSetRating();
        const uploadArtistImageMutation = useArtistImage();

        const albumArtistDetailSort = useAppStore((state) => state.albumArtistDetailSort);
        const sortBy = albumArtistDetailSort.sortBy;
        const sortOrder = albumArtistDetailSort.sortOrder;
        const groupingType = albumArtistDetailSort.groupingType;
        const artistReleaseTypeItems = useArtistReleaseTypeItems();

        const handlePlay = useCallback(
            (type?: Play) => {
                if (!routeId) return;

                if (isOnline) {
                    const targetPlayType = type || playButtonBehavior;
                    if (onlineTopSongs && onlineTopSongs.length > 0) {
                        addToQueueByData(onlineTopSongs, targetPlayType);
                        return;
                    }
                    const streaming = getDesktopBridge()?.hostBridge?.streaming;
                    const parsed = parseOnlineArtistId(routeId);
                    const artistName = detailQuery.data?.name || parsed?.name || '';
                    if (!streaming || (!artistName && !parsed?.artistId)) {
                        return;
                    }
                    const platforms = getMusicStreamingPlatforms(
                        onlineSearch.platforms,
                        onlineSearch.enabled,
                    );
                    void streaming
                        .artistDetail({
                            artistId: parsed?.artistId,
                            limit: 25,
                            name: artistName,
                            platform: parsed?.platform,
                            platforms,
                        })
                        .then((res) => {
                            const songs = mergeSongs([], res.topSongs ?? [], undefined, 25);
                            if (songs.length > 0) {
                                addToQueueByData(songs, targetPlayType);
                            }
                        })
                        .catch((error) => {
                            console.error('Failed to play online artist:', error);
                        });
                    return;
                }

                if (!serverId) return;

                const albums = albumsQuery.data?.items || [];
                const sortedAlbums = sortAlbumList(albums, sortBy, sortOrder);

                const { flatSortedAlbums } = getArtistAlbumsGrouped(
                    sortedAlbums,
                    routeId,
                    groupingType,
                    artistReleaseTypeItems,
                    t,
                    detailQuery.data?.name,
                );

                const albumIds = flatSortedAlbums.map((album) => album.id);
                if (albumIds.length === 0) return;

                const filter = (song: Song) => {
                    if (song.albumArtists.some((artist) => artist.id === albumArtistId)) {
                        return true;
                    }

                    return song.artists.some((artist) => artist.id === albumArtistId);
                };

                addToQueueByFetch(
                    serverId,
                    albumIds,
                    LibraryItem.ALBUM,
                    type || playButtonBehavior,
                    { filter },
                );
            },
            [
                addToQueueByData,
                addToQueueByFetch,
                albumArtistId,
                albumsQuery.data?.items,
                artistReleaseTypeItems,
                detailQuery.data?.name,
                groupingType,
                isOnline,
                onlineSearch.enabled,
                onlineSearch.platforms,
                onlineTopSongs,
                playButtonBehavior,
                routeId,
                serverId,
                sortBy,
                sortOrder,
                t,
            ],
        );

        const handleFavorite = useCallback(() => {
            if (isOnline || !detailQuery.data) return;
            setFavorite(
                detailQuery.data._serverId,
                [detailQuery.data.id],
                LibraryItem.ALBUM_ARTIST,
                !detailQuery.data.userFavorite,
            );
        }, [detailQuery.data, isOnline, setFavorite]);

        const handleUpdateRating = useCallback(
            (rating: number) => {
                if (isOnline || !detailQuery.data) return;

                if (detailQuery.data.userRating === rating) {
                    return setRating(
                        detailQuery.data._serverId,
                        [detailQuery.data.id],
                        LibraryItem.ALBUM_ARTIST,
                        0,
                    );
                }

                return setRating(
                    detailQuery.data._serverId,
                    [detailQuery.data.id],
                    LibraryItem.ALBUM_ARTIST,
                    rating,
                );
            },
            [detailQuery.data, isOnline, setRating],
        );

        const handleMoreOptions = useCallback(
            (e: React.MouseEvent<HTMLButtonElement>) => {
                if (!detailQuery.data) return;
                ContextMenuController.call({
                    cmd: { items: [detailQuery.data], type: LibraryItem.ALBUM_ARTIST },
                    event: e,
                });
            },
            [detailQuery.data],
        );

        const primaryHeaderImageUrl = useItemImageUrl({
            id: detailQuery.data?.imageId || undefined,
            imageUrl: detailQuery.data?.imageUrl,
            itemType: LibraryItem.ALBUM_ARTIST,
            type: 'header',
        });
        const hasManualUpload = Boolean(detailQuery.data?.uploadedImage);
        const headerImageUrl =
            isOnline && primaryHeaderImageUrl
                ? primaryHeaderImageUrl
                : hasManualUpload
                  ? primaryHeaderImageUrl || enrichedArtist.imageUrl
                  : enrichedArtist.imageUrl || primaryHeaderImageUrl;

        const effectiveServer =
            server ??
            (detailQuery.data?._serverType ? { type: detailQuery.data._serverType } : null);
        const showFavorite =
            !isOnline &&
            showFavorites &&
            canFavoriteItem({ item: detailQuery.data, server: effectiveServer });
        const showRating =
            !isOnline &&
            showRatings &&
            canRateItem({ item: detailQuery.data, server: effectiveServer });

        const canUploadArtistImage =
            !isOnline &&
            hasFeature(server, ServerFeature.ARTIST_IMAGE_UPLOAD) &&
            Boolean(detailQuery.data?._serverId);

        const handleArtistImageUpload = useCallback(
            async (file: File) => {
                const artist = detailQuery.data;
                if (isOnline || !artist?._serverId) return;

                const buffer = await file.arrayBuffer();
                uploadArtistImageMutation.mutate({
                    apiClientProps: {
                        serverId: artist._serverId,
                    },
                    body: { image: new Uint8Array(buffer) },
                    query: { id: artist.id },
                });
            },
            [detailQuery.data, isOnline, uploadArtistImageMutation],
        );

        return (
            <LibraryHeader
                imageOverlay={
                    canUploadArtistImage ? (
                        <ArtistImageUploadOverlay
                            data={detailQuery.data}
                            onUploadFile={handleArtistImageUpload}
                        />
                    ) : undefined
                }
                imageUrl={headerImageUrl}
                item={{
                    blurHash: detailQuery.data?.blurHash,
                    imageId:
                        !hasManualUpload && enrichedArtist.imageUrl
                            ? undefined
                            : detailQuery.data?.imageId,
                    imageUrl:
                        isOnline && detailQuery.data?.imageUrl
                            ? detailQuery.data.imageUrl
                            : hasManualUpload
                              ? detailQuery.data?.imageUrl || enrichedArtist.imageUrl
                              : enrichedArtist.imageUrl || detailQuery.data?.imageUrl,
                    route: AppRoute.LIBRARY_ALBUM_ARTISTS,
                    thumbHash: detailQuery.data?.thumbHash,
                    type: LibraryItem.ALBUM_ARTIST,
                }}
                onImageFileDrop={canUploadArtistImage ? handleArtistImageUpload : undefined}
                ref={ref}
                title={detailQuery.data?.name || ''}
            >
                <Stack gap="md" w="100%">
                    <Group className={styles.metadataGroup}>
                        {metadataItems
                            .filter((i) => i.enabled)
                            .map((item, index) => (
                                <Fragment key={`item-${item.id}-${index}`}>
                                    {index > 0 && (
                                        <Text isMuted isNoSelect>
                                            {SEPARATOR_STRING}
                                        </Text>
                                    )}
                                    <Text isMuted={item.secondary}>{item.value}</Text>
                                </Fragment>
                            ))}
                    </Group>
                    <LibraryHeaderMenu
                        favorite={isOnline ? undefined : detailQuery.data?.userFavorite}
                        onFavorite={showFavorite ? handleFavorite : undefined}
                        onMore={handleMoreOptions}
                        onPlay={(type) => handlePlay(type)}
                        onRating={showRating ? handleUpdateRating : undefined}
                        onShuffle={() => handlePlay(Play.SHUFFLE)}
                        rating={isOnline ? undefined : detailQuery.data?.userRating || 0}
                    />
                </Stack>
            </LibraryHeader>
        );
    },
);

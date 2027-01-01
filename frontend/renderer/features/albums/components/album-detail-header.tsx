import { useQuery, useQueryClient } from '@tanstack/react-query';
import { forwardRef, Fragment, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';

import styles from './album-detail-header.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import {
    getMusicStreamingPlatforms,
    isOnlineAlbumId,
} from '/@/renderer/features/artists/api/merge-streaming';
import {
    createFallbackAlbum,
    onlineStreamingQueries,
} from '/@/renderer/features/artists/api/online-streaming-queries';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useEnrichedAlbum } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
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
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCurrentServer,
    useLastfmApiKey,
    useOnlineSearchSettings,
    useShowFavorites,
    useShowRatings,
} from '/@/renderer/store';
import { useArtistRadioCount, usePlayButtonBehavior } from '/@/renderer/store/settings.store';
import { formatDurationString, formatPartialIsoDateUTC, formatSizeString } from '/@/renderer/utils';
import { normalizeReleaseTypes } from '/@/renderer/utils/normalize-release-types';
import { Group } from '/@/shared/components/group/group';
import { Separator } from '/@/shared/components/separator/separator';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { Album, LibraryItem } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

interface AlbumDetailHeaderProps {
    albumData?: Album;
    isOnline?: boolean;
}

export const AlbumDetailHeader = forwardRef<HTMLDivElement, AlbumDetailHeaderProps>(
    ({ albumData, isOnline: isOnlineProp }, ref) => {
        const { albumId } = useParams() as { albumId: string };
        const isOnline = isOnlineProp ?? isOnlineAlbumId(albumId);

        if (isOnline) {
            return <OnlineAlbumDetailHeader albumData={albumData} albumId={albumId} ref={ref} />;
        }

        return <LocalAlbumDetailHeader albumId={albumId} ref={ref} />;
    },
);

const OnlineAlbumDetailHeader = forwardRef<HTMLDivElement, { albumData?: Album; albumId: string }>(
    ({ albumData, albumId }, ref) => {
        const onlineSearch = useOnlineSearchSettings();
        const lastfmApiKey = useLastfmApiKey();
        const platforms = useMemo(
            () => getMusicStreamingPlatforms(onlineSearch.platforms, onlineSearch.enabled),
            [onlineSearch.enabled, onlineSearch.platforms],
        );
        const detailQuery = useQuery({
            ...onlineStreamingQueries.albumDetail({
                initialAlbum: albumData,
                lastfmApiKey: lastfmApiKey || undefined,
                platforms,
                routeId: albumId,
            }),
            enabled: !albumData,
        });

        return (
            <AlbumDetailHeaderView
                albumId={albumId}
                detailData={albumData ?? detailQuery.data ?? createFallbackAlbum(albumId)}
                isOnline
                ref={ref}
            />
        );
    },
);

const LocalAlbumDetailHeader = forwardRef<HTMLDivElement, { albumId: string }>(
    ({ albumId }, ref) => {
        const server = useCurrentServer();
        const detailQuery = useQuery(
            albumQueries.detail({ query: { id: albumId }, serverId: server?.id }),
        );

        return (
            <AlbumDetailHeaderView
                albumId={albumId}
                detailData={detailQuery?.data}
                isOnline={false}
                ref={ref}
            />
        );
    },
);

const AlbumDetailHeaderView = forwardRef<
    HTMLDivElement,
    { albumId: string; detailData?: Album; isOnline: boolean }
>(({ albumId, detailData, isOnline }, ref) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const showRatings = useShowRatings();
    const showFavorites = useShowFavorites();
    const queryClient = useQueryClient();
    const albumRadioCount = useArtistRadioCount();
    const enrichedAlbum = useEnrichedAlbum(detailData);

    const effectiveServer =
        server ?? (detailData?._serverType ? { type: detailData._serverType } : null);
    const showFavorite =
        !isOnline &&
        showFavorites &&
        canFavoriteItem({ item: detailData, server: effectiveServer });
    const showRating =
        !isOnline && showRatings && canRateItem({ item: detailData, server: effectiveServer });

    const { addToQueueByData, addToQueueByFetch } = usePlayer();
    const playButtonBehavior = usePlayButtonBehavior();

    const setRating = useSetRating();
    const setFavorite = useSetFavorite();

    const handleFavorite = showFavorite
        ? () => {
              if (!detailData) return;
              setFavorite(
                  detailData._serverId,
                  [detailData.id],
                  LibraryItem.ALBUM,
                  !detailData.userFavorite,
              );
          }
        : undefined;

    const handleUpdateRating = showRating
        ? (rating: number) => {
              if (!detailData) return;

              if (detailData.userRating === rating) {
                  return setRating(detailData._serverId, [detailData.id], LibraryItem.ALBUM, 0);
              }

              return setRating(detailData._serverId, [detailData.id], LibraryItem.ALBUM, rating);
          }
        : undefined;

    const handlePlay = (type?: Play) => {
        if (isOnline) {
            const songs = detailData?.songs ?? [];
            if (songs.length > 0) {
                addToQueueByData(songs, type || playButtonBehavior);
            }
            return;
        }
        if (!server?.id || !albumId) return;
        addToQueueByFetch(server.id, [albumId], LibraryItem.ALBUM, type || playButtonBehavior);
    };

    const handleMoreOptions = (e: React.MouseEvent<HTMLButtonElement>) => {
        if (!detailData) return;
        ContextMenuController.call({
            cmd: { items: [detailData], type: LibraryItem.ALBUM },
            event: e,
        });
    };

    const handleAlbumRadio = async () => {
        if (isOnline || !server?.id || !albumId) return;

        try {
            const albumRadioSongs = await queryClient.fetchQuery({
                ...songsQueries.albumRadio({
                    query: {
                        albumId: albumId,
                        count: albumRadioCount,
                    },
                    serverId: server.id,
                }),
                queryKey: queryKeys.player.fetch({ albumId: albumId }),
            });
            if (albumRadioSongs && albumRadioSongs.length > 0) {
                addToQueueByData(albumRadioSongs, Play.NOW);
            }
        } catch (error) {
            console.error('Failed to load album radio:', error);
        }
    };

    const releaseYear = detailData?.releaseYear || enrichedAlbum.data?.year || null;
    const releaseDate = detailData?.releaseDate || enrichedAlbum.data?.releaseDate || null;

    const metadataItems = useMemo(() => {
        const items: Array<{ id: string; value: React.ReactNode | string | undefined }> = [];

        const album = detailData;

        if (!album) return [];

        const originalDifferentFromRelease =
            album.originalDate && album.originalDate !== album.releaseDate;

        const originalYearDifferentFromRelease =
            album.originalYear &&
            album.releaseYear != null &&
            album.originalYear !== album.releaseYear;

        const playCount = album?.playCount;

        const trackYearRangeDifferent = album.trackYearRange?.max !== album.trackYearRange?.min;

        if (album.trackYearRange && trackYearRangeDifferent) {
            items.push({
                id: 'trackYearRange',
                value: `${album.trackYearRange.min}-${album.trackYearRange.max}`,
            });
        }

        if (album.originalDate && originalDifferentFromRelease) {
            items.push({
                id: 'originalDate',
                value: `${formatPartialIsoDateUTC(album.originalDate)}`,
            });
        } else if (album.originalYear && originalYearDifferentFromRelease) {
            items.push({
                id: 'originalYear',
                value: `${album.originalYear}`,
            });
        }

        const prefixNecessary = items.length > 0;
        const releasePrefix = prefixNecessary ? `${t('page.albumDetail.released')} ` : '';
        const releaseYearPrefix = prefixNecessary ? `${t('page.albumDetail.released')} ` : '';
        if (releaseDate) {
            items.push({
                id: 'releaseDate',
                value: `${releasePrefix}${formatPartialIsoDateUTC(releaseDate)}`,
            });
        } else if (releaseYear != null && releaseYear > 0) {
            items.push({
                id: 'releaseYear',
                value: `${releaseYearPrefix}${releaseYear}`,
            });
        }

        const songCount = detailData?.songCount || enrichedAlbum.data?.trackCount || 0;
        const duration = detailData?.duration || 0;

        items.push(
            ...[
                {
                    id: 'songCount',
                    value:
                        !isOnline || songCount > 0
                            ? t('entity.trackWithCount', { count: songCount })
                            : undefined,
                },
                {
                    id: 'duration',
                    value: !isOnline || duration > 0 ? formatDurationString(duration) : undefined,
                },
                {
                    id: 'explicitStatus',
                    value: detailData?.explicitStatus,
                },
                {
                    id: 'size',
                    value: detailData?.size ? formatSizeString(detailData.size) : undefined,
                },
                {
                    id: 'playCount',
                    value: playCount ? t('entity.play', { count: playCount }) : undefined,
                },
            ],
        );

        return items.filter((item) => !!item.value);
    }, [detailData, enrichedAlbum.data?.trackCount, isOnline, releaseDate, releaseYear, t]);

    const headerItem = useMemo(() => {
        const album = detailData;

        if (!album) return null;

        const releaseTypes = album.releaseType
            ? normalizeReleaseTypes([album.releaseType], t)
            : null;

        const releaseTypeText = releaseTypes?.length ? releaseTypes[0] : null;

        if (releaseTypeText) {
            return (
                <Group gap="sm">
                    <Text
                        component={Link}
                        fw={600}
                        isLink
                        size="md"
                        to={AppRoute.LIBRARY_ALBUMS}
                        tt="uppercase"
                    >
                        {releaseTypeText}
                    </Text>
                    {album.version && (
                        <>
                            <Text fw={600} isMuted>
                                <Separator />
                            </Text>
                            <Text>{album.version}</Text>
                        </>
                    )}
                </Group>
            );
        }

        return null;
    }, [detailData, t]);

    return (
        <Stack ref={ref}>
            <LibraryHeader
                item={{
                    children: headerItem,
                    dominantColor: detailData?.dominantColor,
                    explicitStatus: detailData?.explicitStatus ?? null,
                    imageId: detailData?.imageId,
                    imageUrl: detailData?.imageUrl || enrichedAlbum.imageUrl,
                    route: AppRoute.LIBRARY_ALBUMS,
                    type: LibraryItem.ALBUM,
                }}
                title={detailData?.name || ''}
            >
                <Stack gap="md" w="100%">
                    <Group className={styles.metadataGroup} gap="xs">
                        {metadataItems.map((item, index) => (
                            <Fragment key={item.id}>
                                {index === 0 && <Text isNoSelect>♫ </Text>}
                                {index > 0 && (
                                    <Text isMuted isNoSelect>
                                        <Separator />
                                    </Text>
                                )}
                                <Text fw={400}>{item.value}</Text>
                            </Fragment>
                        ))}
                    </Group>
                    <Group className={styles.metadataGroup}>
                        <JoinedArtists
                            artistName={detailData?.albumArtistName || ''}
                            artists={detailData?.albumArtists || []}
                        />
                    </Group>
                    <LibraryHeaderMenu
                        favorite={isOnline ? undefined : detailData?.userFavorite}
                        onAlbumRadio={isOnline ? undefined : handleAlbumRadio}
                        onFavorite={handleFavorite}
                        onMore={handleMoreOptions}
                        onPlay={(type) => handlePlay(type)}
                        onRating={handleUpdateRating}
                        onShuffle={() => handlePlay(Play.SHUFFLE)}
                        rating={isOnline ? undefined : detailData?.userRating || 0}
                    />
                </Stack>
            </LibraryHeader>
        </Stack>
    );
});

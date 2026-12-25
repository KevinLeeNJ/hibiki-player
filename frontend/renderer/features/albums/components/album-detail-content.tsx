import type {
    ItemListStateActions,
    ItemListStateItemWithRequiredProperties,
} from '/@/renderer/components/item-list/helpers/item-list-state';

import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import styles from './album-detail-content.module.css';
import { AlbumMetadataTags } from './album-metadata-tags';
import { DetailGenres, DetailLinks } from './detail-metadata';

import { useGridCarouselContainerQuery } from '/@/renderer/components/grid-carousel/grid-carousel-v2';
import { useItemListStateSubscription } from '/@/renderer/components/item-list/helpers/item-list-state';
import { playSongFromItemListControl } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { SONG_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { AlbumInfiniteCarousel } from '/@/renderer/features/albums/components/album-infinite-carousel';
import { useAlbumStreamingCompletion } from '/@/renderer/features/albums/hooks/use-album-streaming-completion';
import {
    getMusicStreamingPlatforms,
    isOnlineAlbumId,
} from '/@/renderer/features/artists/api/merge-streaming';
import {
    createFallbackAlbum,
    onlineStreamingQueries,
} from '/@/renderer/features/artists/api/online-streaming-queries';
import { normalizeTrackTitleKey } from '/@/renderer/features/metadata-enrichment/metadata-enrichment-service';
import { useEnrichedAlbum } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { LiquidReveal } from '/@/renderer/features/shared/components/liquid-reveal';
import {
    ListConfigMenu,
    SONG_DISPLAY_TYPES,
} from '/@/renderer/features/shared/components/list-config-menu';
import {
    CLIENT_SIDE_SONG_FILTERS,
    ListSortByDropdownControlled,
} from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { ListSortOrderToggleButtonControlled } from '/@/renderer/features/shared/components/list-sort-order-toggle-button';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { buildAlbumExternalLinks } from '/@/renderer/features/shared/utils/external-link-urls';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import {
    useCurrentServer,
    useLastfmApiKey,
    useOnlineSearchSettings,
    usePlayerSong,
} from '/@/renderer/store';
import { useExternalLinks, useSettingsStore } from '/@/renderer/store/settings.store';
import { sentenceCase } from '/@/renderer/utils';
import { replaceURLWithHTMLLinks } from '/@/renderer/utils/linkify';
import { sortSongList } from '/@/shared/api/utils';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Spoiler } from '/@/shared/components/spoiler/spoiler';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import {
    Album,
    AlbumListSort,
    LibraryItem,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey, ListDisplayType } from '/@/shared/types/types';

interface AlbumDetailContentProps {
    albumData?: Album;
    isLoadingSongs?: boolean;
    isOnline?: boolean;
}

export const AlbumDetailContent = ({
    albumData,
    isLoadingSongs,
    isOnline: isOnlineProp,
}: AlbumDetailContentProps) => {
    const { albumId } = useParams() as { albumId: string };
    const isOnline = isOnlineProp ?? isOnlineAlbumId(albumId);

    if (isOnline) {
        return (
            <OnlineAlbumDetailContent
                albumData={albumData}
                albumId={albumId}
                isLoadingSongs={isLoadingSongs}
            />
        );
    }

    return <LocalAlbumDetailContent albumId={albumId} />;
};

const OnlineAlbumDetailContent = ({
    albumData,
    albumId,
    isLoadingSongs,
}: {
    albumData?: Album;
    albumId: string;
    isLoadingSongs?: boolean;
}) => {
    const onlineSearch = useOnlineSearchSettings();
    const lastfmApiKey = useLastfmApiKey();
    const platforms = useMemo(
        () => getMusicStreamingPlatforms(onlineSearch.platforms, onlineSearch.enabled),
        [onlineSearch.enabled, onlineSearch.platforms],
    );
    const detailQuery = useQuery(
        onlineStreamingQueries.albumDetail({
            initialAlbum: albumData,
            lastfmApiKey: lastfmApiKey || undefined,
            platforms,
            routeId: albumId,
        }),
    );
    const album = detailQuery.data ?? albumData ?? createFallbackAlbum(albumId);
    const loadingSongs = Boolean(
        isLoadingSongs || (detailQuery.isPending && (album.songs?.length ?? 0) === 0),
    );

    return <AlbumDetailContentView album={album} isLoadingSongs={loadingSongs} isOnline />;
};

const LocalAlbumDetailContent = ({ albumId }: { albumId: string }) => {
    const server = useCurrentServer();
    const detailQuery = useSuspenseQuery(
        albumQueries.detail({ query: { id: albumId }, serverId: server.id }),
    );

    return <AlbumDetailContentView album={detailQuery.data} isOnline={false} />;
};

const AlbumDetailContentView = ({
    album,
    isLoadingSongs = false,
    isOnline,
}: {
    album: Album;
    isLoadingSongs?: boolean;
    isOnline: boolean;
}) => {
    const externalLinkFlags = useExternalLinks();
    const enrichedAlbum = useEnrichedAlbum(album);

    const comment = album?.comment || enrichedAlbum.data?.description || undefined;
    const releaseYear = album?.releaseYear || enrichedAlbum.data?.year || undefined;
    const primaryLabels = album?.recordLabels ?? [];
    const labels =
        primaryLabels.length > 0
            ? primaryLabels
            : enrichedAlbum.data?.recordLabel
              ? [enrichedAlbum.data.recordLabel]
              : primaryLabels;
    const mbzId = album?.mbzId || enrichedAlbum.data?.mbzId;
    const completedSongs = useAlbumStreamingCompletion(
        album,
        enrichedAlbum.data?.platformIds,
        !isOnline,
    );
    const enrichedSongs = useMemo(() => {
        const songs = isOnline ? (album?.songs ?? []) : completedSongs;
        const trackNumbers = enrichedAlbum.data?.trackNumbers;
        const fallbackYear = enrichedAlbum.data?.year;
        if (!trackNumbers && !fallbackYear) {
            return songs;
        }
        return songs.map((song) => {
            const needsTrack = !song.trackNumber || song.trackNumber <= 0;
            const needsYear = !song.releaseYear || song.releaseYear <= 0;
            if (!needsTrack && !needsYear) return song;
            const matchedTrack =
                needsTrack && trackNumbers
                    ? trackNumbers[normalizeTrackTitleKey(song.name)]
                    : undefined;
            if (!matchedTrack && !(needsYear && fallbackYear)) return song;
            return {
                ...song,
                ...(needsYear && fallbackYear ? { releaseYear: fallbackYear } : {}),
                ...(matchedTrack ? { trackNumber: matchedTrack } : {}),
            };
        });
    }, [
        album?.songs,
        completedSongs,
        enrichedAlbum.data?.trackNumbers,
        enrichedAlbum.data?.year,
        isOnline,
    ]);

    return (
        <div className={styles.contentContainer}>
            <div className={styles.detailContainer}>
                <LiquidReveal revealKey="album-comment" show={Boolean(comment)}>
                    <Spoiler maxHeight={75}>
                        <Text pb="md">{comment ? replaceURLWithHTMLLinks(comment) : null}</Text>
                    </Spoiler>
                </LiquidReveal>
                <div className={styles.contentLayout}>
                    <div className={styles.songsColumn}>
                        {enrichedSongs.length > 0 ? (
                            <AlbumDetailSongsTable songs={enrichedSongs} />
                        ) : isLoadingSongs ? (
                            <Stack align="center" justify="center" py="xl">
                                <Spinner />
                            </Stack>
                        ) : null}
                    </div>
                    <div className={styles.metadataColumn}>
                        <DetailGenres
                            fallback={enrichedAlbum.data?.genres}
                            genres={album?.genres}
                            styles={styles}
                        />
                        <AlbumMetadataTags album={album} />
                        <DetailLinks
                            links={buildAlbumExternalLinks(externalLinkFlags, {
                                albumArtist: album?.albumArtistName,
                                albumName: album?.name,
                                mbzId: mbzId || undefined,
                                mbzReleaseGroupId: album?.mbzReleaseGroupId,
                                platformIds: enrichedAlbum.data?.platformIds,
                            })}
                            styles={styles}
                        />
                    </div>
                </div>
                <LiquidReveal revealKey="album-labels" show={labels.length > 0}>
                    <Stack gap="xs">
                        {labels.map((label) => (
                            <Text isMuted key={`label-${label}`} size="sm">
                                ℗{releaseYear ? ` ${releaseYear}` : ''} {label}
                            </Text>
                        ))}
                    </Stack>
                </LiquidReveal>
                {!isOnline && <AlbumDetailCarousels data={album} />}
            </div>
        </div>
    );
};

interface AlbumDetailSongsTableProps {
    songs: Song[];
}

interface DiscGroupRowProps {
    discGroup: {
        discNumber: number;
        discSubtitle: null | string;
    };
    groupItems: unknown[];
    internalState: ItemListStateActions;
    t: (key: string, options?: any) => string;
}

const DiscGroupRow = ({ discGroup, groupItems, internalState, t }: DiscGroupRowProps) => {
    const selectionVersion = useItemListStateSubscription(internalState, (state) =>
        state ? state.version : 0,
    );

    const selectedCount = groupItems.filter((item) => {
        if (!item || typeof item !== 'object' || !('id' in item)) return false;
        const rowId = internalState.extractRowId(item);
        return rowId ? internalState.isSelected(rowId) : false;
    }).length;

    const isAllSelected = selectedCount === groupItems.length;

    void selectionVersion;

    const handleCheckboxChange = () => {
        const selectableItems = groupItems.filter(
            (item): item is ItemListStateItemWithRequiredProperties =>
                item !== null && typeof item === 'object',
        );

        if (isAllSelected) {
            // Deselect all items in the group
            const currentlySelected =
                internalState.getSelected() as ItemListStateItemWithRequiredProperties[];
            const groupItemIds = new Set(
                selectableItems.map((item) => internalState.extractRowId(item)).filter(Boolean),
            );
            const itemsToKeep = currentlySelected.filter(
                (item) => !groupItemIds.has(internalState.extractRowId(item) || ''),
            );
            internalState.setSelected(itemsToKeep);
        } else {
            // Select all items in the group (add to existing selection)
            const currentlySelected =
                internalState.getSelected() as ItemListStateItemWithRequiredProperties[];
            const selectedIds = new Set(
                currentlySelected.map((item) => internalState.extractRowId(item)).filter(Boolean),
            );
            const itemsToAdd = selectableItems.filter(
                (item) => !selectedIds.has(internalState.extractRowId(item) || ''),
            );
            internalState.setSelected([...currentlySelected, ...itemsToAdd]);
        }
    };

    return (
        <Group align="center" h="100%" px="md" w="100%">
            <Checkbox
                checked={isAllSelected}
                id={`disc-${discGroup.discNumber}`}
                label={
                    <Text component="label" size="sm" truncate>
                        {t('common.disc')} {discGroup.discNumber}
                        {discGroup.discSubtitle && ` - ${discGroup.discSubtitle}`}
                    </Text>
                }
                onChange={handleCheckboxChange}
                size="xs"
            />
        </Group>
    );
};

function AlbumDetailCarousels({ data }: { data: Album }) {
    const { t } = useTranslation();

    const genreCarousels = useMemo(() => {
        const genreLimit = 2;
        const selectedGenres = data?.genres?.slice(0, genreLimit);

        if (!selectedGenres || selectedGenres.length === 0) return [];

        return selectedGenres
            .map((genre) => {
                const uniqueId = `moreFromGenre-${genre.id}`;
                return {
                    enableRefresh: true,
                    excludeIds: data?.id ? [data.id] : undefined,
                    isHidden: !genre,
                    query: {
                        genreIds: [genre.id],
                    },
                    rowCount: 1,
                    sortBy: AlbumListSort.RANDOM,
                    sortOrder: SortOrder.ASC,
                    title: sentenceCase(
                        t('page.albumDetail.moreFromGeneric', {
                            item: genre.name,
                        }),
                    ),
                    uniqueId,
                };
            })
            .filter((carousel) => !carousel.isHidden);
    }, [data, t]);

    const carousels = useMemo(() => {
        const moreFromArtistUniqueId = 'moreFromArtist';
        return [
            {
                enableRefresh: false,
                excludeIds: data?.id ? [data.id] : undefined,
                isHidden: !data?.albumArtists?.[0]?.id,
                query: {
                    artistIds: data?.albumArtists.length ? [data?.albumArtists[0].id] : undefined,
                },
                rowCount: 1,
                sortBy: AlbumListSort.YEAR,
                sortOrder: SortOrder.DESC,
                title: t('page.albumDetail.moreFromArtist'),
                uniqueId: moreFromArtistUniqueId,
            },
            ...genreCarousels,
        ];
    }, [data.albumArtists, data.id, genreCarousels, t]);

    const cq = useGridCarouselContainerQuery();

    return (
        <Stack gap="lg" mt="3rem" ref={cq.ref}>
            {carousels
                .filter((c) => !c.isHidden)
                .map((carousel) => (
                    <AlbumInfiniteCarousel
                        containerQuery={cq}
                        enableRefresh={carousel.enableRefresh}
                        excludeIds={carousel.excludeIds}
                        key={`carousel-${carousel.uniqueId}`}
                        query={carousel.query}
                        rowCount={carousel.rowCount}
                        sortBy={carousel.sortBy}
                        sortOrder={carousel.sortOrder}
                        title={carousel.title}
                    />
                ))}
        </Stack>
    );
}

const AlbumDetailSongsTable = ({ songs }: AlbumDetailSongsTableProps) => {
    const { t } = useTranslation();
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearchTerm] = useDebouncedValue(searchTerm, 300);
    const tableConfig = useSettingsStore((state) => state.lists[ItemListKey.ALBUM_DETAIL]?.table);

    const currentSong = usePlayerSong();

    const [sortBy, setSortBy] = useState<SongListSort>(SongListSort.ID);
    const [sortOrder, setSortOrder] = useState<SortOrder>(SortOrder.ASC);

    const columns = useMemo(() => {
        return tableConfig?.columns || [];
    }, [tableConfig?.columns]);

    const filteredSongs = useMemo(() => {
        return sortSongList(
            searchLibraryItems(songs, debouncedSearchTerm, LibraryItem.SONG),
            sortBy,
            sortOrder,
        );
    }, [songs, debouncedSearchTerm, sortBy, sortOrder]);

    const { handleColumnReordered } = useItemListColumnReorder({
        itemListKey: ItemListKey.ALBUM_DETAIL,
    });

    const { handleColumnResized } = useItemListColumnResize({
        itemListKey: ItemListKey.ALBUM_DETAIL,
    });

    const discGroups = useMemo(() => {
        if (filteredSongs.length === 0) return [];

        const groups: Array<{
            discNumber: number;
            discSubtitle: null | string;
            itemCount: number;
        }> = [];
        let lastDiscNumber = -1;
        let currentGroupStartIndex = 0;

        filteredSongs.forEach((song, index) => {
            if (song.discNumber !== lastDiscNumber) {
                // If we have a previous group, calculate its item count
                if (groups.length > 0) {
                    groups[groups.length - 1].itemCount = index - currentGroupStartIndex;
                }
                // Start a new group
                groups.push({
                    discNumber: song.discNumber,
                    discSubtitle: song.discSubtitle,
                    itemCount: 0, // Will be calculated when we encounter the next group or end
                });
                currentGroupStartIndex = index;
                lastDiscNumber = song.discNumber;
            }
        });

        // Set item count for the last group
        if (groups.length > 0) {
            groups[groups.length - 1].itemCount = filteredSongs.length - currentGroupStartIndex;
        }

        return groups;
    }, [filteredSongs]);

    const groups = useMemo(() => {
        // Remove groups when filtering
        if (debouncedSearchTerm?.trim()) {
            return undefined;
        }

        // Remove groups when sorting
        if (sortBy !== SongListSort.ID) {
            return undefined;
        }

        if (discGroups.length <= 1) {
            return undefined;
        }

        return discGroups.map((discGroup) => ({
            cellClassName: styles.discGroupRowCell,
            itemCount: discGroup.itemCount,
            render: ({
                data,
                internalState,
                startDataIndex,
            }: {
                data: unknown[];
                groupIndex: number;
                index: number;
                internalState: ItemListStateActions;
                startDataIndex: number;
            }) => {
                const groupItems = data.slice(startDataIndex, startDataIndex + discGroup.itemCount);

                return (
                    <DiscGroupRow
                        discGroup={discGroup}
                        groupItems={groupItems}
                        internalState={internalState}
                        t={t}
                    />
                );
            },
            rowHeight: 40,
        }));
    }, [debouncedSearchTerm, sortBy, discGroups, t]);

    const player = usePlayer();

    const overrideControls: Partial<ItemControls> = useMemo(() => {
        return {
            onDoubleClick: ({ index, internalState, item, meta }) => {
                if (!item) {
                    return;
                }

                playSongFromItemListControl({
                    index,
                    internalState,
                    item: item as Song,
                    meta,
                    player,
                });
            },
        };
    }, [player]);

    const binding = useSettingsStore((state) => state.hotkeys.bindings.localSearch);

    const searchInputRef = useRef<HTMLInputElement>(null);

    useHotkeys([
        [
            binding.hotkey,
            () => {
                searchInputRef.current?.focus();
            },
        ],
    ]);

    if (!tableConfig || columns.length === 0) {
        return null;
    }

    const currentSongId = currentSong?.id;

    return (
        <Stack gap="md">
            <Group gap="sm" w="100%">
                <TextInput
                    classNames={{ input: styles.searchTextInput }}
                    data-search-input="true"
                    flex={1}
                    leftSection={<Icon icon="search" />}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={t('common.search')}
                    ref={searchInputRef}
                    rightSection={
                        searchTerm ? (
                            <ActionIcon
                                icon="x"
                                onClick={() => setSearchTerm('')}
                                size="sm"
                                variant="transparent"
                            />
                        ) : null
                    }
                    value={searchTerm}
                />
                <ListSortByDropdownControlled
                    filters={CLIENT_SIDE_SONG_FILTERS}
                    itemType={LibraryItem.SONG}
                    setSortBy={(value) => setSortBy(value as SongListSort)}
                    sortBy={sortBy}
                />
                <ListSortOrderToggleButtonControlled
                    setSortOrder={(value) => setSortOrder(value as SortOrder)}
                    sortOrder={sortOrder}
                />
                <ListConfigMenu
                    displayTypes={[
                        { hidden: true, value: ListDisplayType.GRID },
                        ...SONG_DISPLAY_TYPES,
                    ]}
                    listKey={ItemListKey.ALBUM_DETAIL}
                    optionsConfig={{
                        table: {
                            itemsPerPage: { hidden: true },
                            pagination: { hidden: true },
                        },
                    }}
                    tableColumnsData={SONG_TABLE_COLUMNS}
                />
            </Group>
            <ItemTableList
                activeRowId={currentSongId}
                autoFitColumns={tableConfig.autoFitColumns}
                CellComponent={ItemTableListColumn}
                columns={columns}
                data={filteredSongs}
                enableAlternateRowColors={tableConfig.enableAlternateRowColors}
                enableDrag
                enableDragScroll={false}
                enableEntranceAnimation={false}
                enableExpansion={false}
                enableHeader={tableConfig.enableHeader}
                enableHorizontalBorders={tableConfig.enableHorizontalBorders}
                enableRowHoverHighlight={tableConfig.enableRowHoverHighlight}
                enableSelection
                enableSelectionDialog={false}
                enableStickyGroupRows
                enableStickyHeader
                enableVerticalBorders={tableConfig.enableVerticalBorders}
                groups={groups}
                itemType={LibraryItem.SONG}
                onColumnReordered={handleColumnReordered}
                onColumnResized={handleColumnResized}
                overrideControls={overrideControls}
                size={tableConfig.size}
            />
        </Stack>
    );
};

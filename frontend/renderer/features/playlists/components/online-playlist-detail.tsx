import type {
    StreamingPlaylist,
    StreamingPlaylistPlatform,
    StreamingTrack,
} from '/@/shared/backend/streaming';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { api } from '/@/renderer/api';
import { buildPlayableSongControls } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import {
    ONLINE_PLATFORM_ICONS,
    ONLINE_PLATFORM_LABELS,
} from '/@/renderer/components/item-list/item-table-list/columns/online-source-badge';
import { PLAYLIST_SONG_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { ListContext, useListContext } from '/@/renderer/context/list-context';
import { isSameTrack } from '/@/renderer/features/artists/utils/track-match';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    onlinePlaylistTracksQueryKey,
    resolveOnlineCoverUrl,
    useAllOnlinePlaylists,
} from '/@/renderer/features/playlists/api/online-playlists';
import {
    streamingTrackToSong,
    streamingTrackToTableRow,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { ListConfigMenu } from '/@/renderer/features/shared/components/list-config-menu';
import { ListDisplayTypeToggleButton } from '/@/renderer/features/shared/components/list-display-type-toggle-button';
import { SearchInput } from '/@/renderer/features/shared/components/search-input';
import { StaticItemList } from '/@/renderer/features/shared/components/static-item-list';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { LibraryItem, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey, Play } from '/@/shared/types/types';

const HIDDEN_PAGINATION_OPTIONS = {
    grid: { itemsPerPage: { hidden: true }, pagination: { hidden: true } },
    table: { itemsPerPage: { hidden: true }, pagination: { hidden: true } },
};

interface OnlinePlaylistTracksViewProps {
    isLikedView?: boolean;
    onPlayRef?: (playFn: (() => void) | null) => void;
    onSearchTermChange?: (value: string) => void;
    platform: StreamingPlaylistPlatform;
    playlist: StreamingPlaylist;
    searchTerm?: string;
    showSearchInput?: boolean;
}

export function OnlinePlaylistDetailRoute({
    platform,
    playlistId,
}: {
    platform: StreamingPlaylistPlatform;
    playlistId: string;
}) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { nonLikedPlaylists, nonLikedRows } = useAllOnlinePlaylists();
    const [searchTerm, setSearchTerm] = useState('');
    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    const [playFn, setPlayFn] = useState<(() => void) | null>(null);

    const matchedPlaylist = nonLikedPlaylists.find(
        (pl) => pl.platform === platform && pl.id === playlistId,
    );
    const matchedRow = nonLikedRows.find(
        (row) => row._onlinePlaylist.platform === platform && row._onlinePlaylist.id === playlistId,
    );
    const fallbackPlaylist: StreamingPlaylist = matchedPlaylist ?? {
        coverUrl: null,
        creator: null,
        id: playlistId,
        isLiked: false,
        name: t(ONLINE_PLATFORM_LABELS[platform]),
        platform,
        trackCount: itemCount ?? 0,
    };

    const providerValue = useMemo(
        () => ({ itemCount, pageKey: ItemListKey.PLAYLIST_SONG, setItemCount }),
        [itemCount],
    );

    const handlePlayRef = useCallback((fn: (() => void) | null) => {
        setPlayFn(() => fn);
    }, []);

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                <PageHeader>
                    <Flex justify="space-between" w="100%">
                        <LibraryHeaderBar ignoreMaxWidth>
                            <ActionIcon
                                aria-label={t('common.back')}
                                icon="arrowLeftS"
                                onClick={() => navigate(AppRoute.PLAYLISTS)}
                                variant="subtle"
                            />
                            <ActionIcon
                                aria-label={t('player.play', { postProcess: 'sentenceCase' })}
                                disabled={!playFn}
                                icon="mediaPlay"
                                onClick={() => playFn?.()}
                                size="lg"
                                variant="filled"
                            />
                            <Icon color="muted" icon={ONLINE_PLATFORM_ICONS[platform]} size="md" />
                            <LibraryHeaderBar.Title>
                                <TextTitle isNoSelect order={3}>
                                    {fallbackPlaylist.name}
                                </TextTitle>
                            </LibraryHeaderBar.Title>
                            <LibraryHeaderBar.Badge isLoading={itemCount === undefined}>
                                {itemCount}
                            </LibraryHeaderBar.Badge>
                            {matchedRow && (
                                <ActionIcon
                                    aria-label={t('setting.onlineSearch.moreActions', {
                                        defaultValue: 'More actions',
                                    })}
                                    icon="ellipsisVertical"
                                    onClick={(event) => {
                                        event.preventDefault();
                                        void ContextMenuController.call({
                                            cmd: {
                                                items: [matchedRow],
                                                type: LibraryItem.PLAYLIST,
                                            },
                                            event,
                                        });
                                    }}
                                    variant="subtle"
                                />
                            )}
                        </LibraryHeaderBar>
                        <Group>
                            <SearchInput
                                onChange={(e) => setSearchTerm(e.target.value)}
                                value={searchTerm}
                            />
                        </Group>
                    </Flex>
                </PageHeader>
                <OnlinePlaylistTracksView
                    onPlayRef={handlePlayRef}
                    onSearchTermChange={setSearchTerm}
                    platform={platform}
                    playlist={fallbackPlaylist}
                    searchTerm={searchTerm}
                    showSearchInput={false}
                />
            </ListContext.Provider>
        </AnimatedPage>
    );
}

export function OnlinePlaylistTracksView({
    isLikedView = false,
    onPlayRef,
    onSearchTermChange,
    platform,
    playlist,
    searchTerm: controlledSearch,
    showSearchInput = true,
}: OnlinePlaylistTracksViewProps) {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const { setItemCount } = useListContext();
    const player = usePlayer();
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    const [importing, setImporting] = useState(false);
    const [localSearch, setLocalSearch] = useState('');
    const searchTerm = controlledSearch ?? localSearch;
    const setSearchTerm = onSearchTermChange ?? setLocalSearch;
    const [debouncedSearchTerm] = useDebouncedValue(searchTerm, 200);

    const tracksQuery = useQuery({
        enabled: Boolean(streaming),
        queryFn: async () => streaming?.playlistTracks(platform, playlist.id),
        queryKey: onlinePlaylistTracksQueryKey(platform, playlist.id),
        staleTime: 60_000,
    });

    const tracks: StreamingTrack[] = useMemo(
        () => tracksQuery.data?.tracks ?? [],
        [tracksQuery.data?.tracks],
    );

    const trackRows = useMemo(() => {
        const rows = tracks.map((track) => {
            const base = streamingTrackToTableRow(
                track,
                resolveOnlineCoverUrl(track.coverUrl, `stream:${track.platform}:${track.id}`),
            );
            return {
                ...base,
                playlistItemId: track.id,
                userFavorite: isLikedView,
            };
        });
        return debouncedSearchTerm?.trim()
            ? searchLibraryItems(rows, debouncedSearchTerm, LibraryItem.SONG)
            : rows;
    }, [debouncedSearchTerm, isLikedView, tracks]);

    useEffect(() => {
        if (!tracksQuery.isLoading) setItemCount?.(trackRows.length);
    }, [setItemCount, trackRows.length, tracksQuery.isLoading]);

    const playAll = useCallback(() => {
        if (tracks.length === 0) return;
        player.addToQueueByData(tracks.map(streamingTrackToSong), Play.NOW);
    }, [player, tracks]);

    useEffect(() => {
        onPlayRef?.(tracks.length > 0 ? playAll : null);
        return () => onPlayRef?.(null);
    }, [onPlayRef, playAll, tracks.length]);

    const trackControls = useMemo(
        () => buildPlayableSongControls(player, trackRows),
        [player, trackRows],
    );

    const importToLibrary = async () => {
        if (!serverId || tracks.length === 0) return;
        setImporting(true);
        try {
            const matchedIds: string[] = [];
            for (const track of tracks) {
                const res = await api.controller.getSongList({
                    apiClientProps: { serverId },
                    query: {
                        limit: 5,
                        searchTerm: track.title,
                        sortBy: SongListSort.NAME,
                        sortOrder: SortOrder.ASC,
                        startIndex: 0,
                    },
                });
                const match = res?.items?.find((song) =>
                    isSameTrack(
                        { durationMs: song.duration || 0, title: song.name },
                        { durationMs: track.durationMs ?? 0, title: track.title },
                    ),
                );
                if (match && !matchedIds.includes(match.id)) matchedIds.push(match.id);
            }
            if (matchedIds.length === 0) {
                toast.info({ message: t('page.favorites.onlineNoMatches') });
                return;
            }
            const created = await api.controller.createPlaylist({
                apiClientProps: { serverId },
                body: {
                    comment: `Imported from ${platform}`,
                    name: playlist.name,
                    public: false,
                },
            });
            if (created?.id) {
                await api.controller.addToPlaylist({
                    apiClientProps: { serverId },
                    body: { songId: matchedIds },
                    query: { id: created.id },
                });
            }
            toast.success({
                message: t('page.favorites.onlineImported', {
                    matched: matchedIds.length,
                    total: tracks.length,
                }),
            });
        } catch (err) {
            toast.error({ message: err instanceof Error ? err.message : t('error.genericError') });
        } finally {
            setImporting(false);
        }
    };

    return (
        <Flex direction="column" flex={1} mih={0} w="100%">
            <FilterBar>
                <Group gap="sm" justify="space-between" w="100%" wrap="nowrap">
                    <Group gap="xs" wrap="nowrap">
                        {showSearchInput && (
                            <SearchInput
                                onChange={(e) => setSearchTerm(e.target.value)}
                                value={searchTerm}
                            />
                        )}
                        {serverId && (
                            <Button
                                disabled={tracks.length === 0}
                                loading={importing}
                                onClick={() => void importToLibrary()}
                                size="compact-sm"
                                variant="default"
                            >
                                {t('page.favorites.importMatched')}
                            </Button>
                        )}
                    </Group>
                    <Group gap="xs" wrap="nowrap">
                        <ListDisplayTypeToggleButton listKey={ItemListKey.PLAYLIST_SONG} />
                        <ListConfigMenu
                            listKey={ItemListKey.PLAYLIST_SONG}
                            optionsConfig={HIDDEN_PAGINATION_OPTIONS}
                            tableColumnsData={PLAYLIST_SONG_TABLE_COLUMNS}
                        />
                    </Group>
                </Group>
            </FilterBar>
            <div style={{ flex: 1, minHeight: 0 }}>
                {tracksQuery.isLoading ? (
                    <Spinner container />
                ) : tracksQuery.error ? (
                    <Stack align="center" justify="center" p="xl">
                        <Text isMuted size="sm">
                            {tracksQuery.error instanceof Error
                                ? tracksQuery.error.message
                                : t('error.genericError')}
                        </Text>
                    </Stack>
                ) : trackRows.length === 0 ? (
                    <Stack align="center" justify="center" p="xl">
                        <Text isMuted size="sm">
                            {t('common.noResultsFromQuery')}
                        </Text>
                    </Stack>
                ) : (
                    <StaticItemList
                        data={trackRows}
                        itemType={isLikedView ? LibraryItem.SONG : LibraryItem.PLAYLIST_SONG}
                        listKey={ItemListKey.PLAYLIST_SONG}
                        overrideControls={trackControls}
                    />
                )}
            </div>
        </Flex>
    );
}

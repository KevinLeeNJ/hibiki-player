import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { ONLINE_PLATFORM_ICONS } from '/@/renderer/components/item-list/item-table-list/columns/online-source-badge';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { useListContext } from '/@/renderer/context/list-context';
import { AlbumListHeaderFilters } from '/@/renderer/features/albums/components/album-list-header-filters';
import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import { AlbumArtistListHeaderFilters } from '/@/renderer/features/artists/components/album-artist-list-header-filters';
import { useAlbumArtistListFilters } from '/@/renderer/features/artists/hooks/use-album-artist-list-filters';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { ListSearchInput } from '/@/renderer/features/shared/components/list-search-input';
import { DefaultPlayButton } from '/@/renderer/features/shared/components/play-button';
import { SearchInput } from '/@/renderer/features/shared/components/search-input';
import {
    type SourceIconTabItem,
    SourceIconTabs,
} from '/@/renderer/features/shared/components/source-icon-tabs';
import { SongListHeaderFilters } from '/@/renderer/features/songs/components/song-list-header-filters';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { StreamingPlaylistPlatform } from '/@/shared/backend/streaming';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { LibraryItem } from '/@/shared/types/domain-types';

interface FavoritesHeaderProps {
    activePlatform?: StreamingPlaylistPlatform;
    itemType: LibraryItem;
    loggedInPlatforms?: StreamingPlaylistPlatform[];
    onlineSearchTerm?: string;
    onOnlineSearchChange?: (value: string) => void;
    onPlayOnline?: (() => void) | null;
}

export const FavoritesHeader = ({
    activePlatform,
    itemType,
    loggedInPlatforms = [],
    onlineSearchTerm = '',
    onOnlineSearchChange,
    onPlayOnline,
}: FavoritesHeaderProps) => {
    const { t } = useTranslation();
    const { customFilters, itemCount } = useListContext();
    const navigate = useNavigate();

    const albumFilters = useAlbumListFilters();
    const albumArtistFilters = useAlbumArtistListFilters();
    const songFilters = useSongListFilters();

    const playQuery = useMemo(() => {
        let query = {};
        switch (itemType) {
            case LibraryItem.ALBUM:
                query = albumFilters.query;
                break;
            case LibraryItem.ALBUM_ARTIST:
                query = albumArtistFilters.query;
                break;
            case LibraryItem.SONG:
                query = songFilters.query;
                break;
        }

        return {
            ...query,
            ...(customFilters ?? {}),
        };
    }, [albumFilters.query, albumArtistFilters.query, songFilters.query, customFilters, itemType]);

    const handleItemTypeChange = useCallback(
        (type: LibraryItem) => {
            albumFilters.clear();
            songFilters.clear();
            albumArtistFilters.clear();
            navigate(`?type=${type}`, { replace: true });
        },
        [albumFilters, albumArtistFilters, songFilters, navigate],
    );

    const handleSourceChange = useCallback(
        (value: string) => {
            navigate(
                value === 'library' ? `?type=${itemType}` : `?type=${itemType}&source=${value}`,
                { replace: true },
            );
        },
        [itemType, navigate],
    );

    const sourceItems = useMemo<SourceIconTabItem[]>(
        () => [
            { icon: 'library', label: t('page.favorites.sourceLibrary'), value: 'library' },
            ...loggedInPlatforms.map((platform) => ({
                icon: ONLINE_PLATFORM_ICONS[platform],
                label: t(`setting.onlineSearch.platforms.${platform}`),
                value: platform,
            })),
        ],
        [loggedInPlatforms, t],
    );

    return (
        <Stack gap={0}>
            <PageHeader>
                <Flex justify="space-between" w="100%">
                    <LibraryHeaderBar ignoreMaxWidth>
                        {activePlatform ? (
                            <DefaultPlayButton
                                disabled={!onPlayOnline}
                                onClick={() => onPlayOnline?.()}
                                variant="filled"
                            />
                        ) : (
                            <PlayButton itemType={itemType} query={playQuery} />
                        )}
                        <LibraryHeaderBar.Title>
                            <TextTitle isNoSelect order={3}>
                                {t('page.favorites.title')}
                            </TextTitle>
                        </LibraryHeaderBar.Title>
                        <LibraryHeaderBar.Badge isLoading={itemCount === undefined}>
                            {itemCount}
                        </LibraryHeaderBar.Badge>
                        {loggedInPlatforms.length > 0 && (
                            <SourceIconTabs
                                items={sourceItems}
                                onChange={handleSourceChange}
                                value={activePlatform ?? 'library'}
                            />
                        )}
                    </LibraryHeaderBar>
                    <Group>
                        {activePlatform ? (
                            <SearchInput
                                onChange={(e) => onOnlineSearchChange?.(e.target.value)}
                                value={onlineSearchTerm}
                            />
                        ) : (
                            <ListSearchInput />
                        )}
                    </Group>
                </Flex>
            </PageHeader>
            {!activePlatform && (
                <>
                    <FilterBar>
                        <SegmentedControl
                            data={[
                                { label: t('entity.track', { count: 2 }), value: LibraryItem.SONG },
                                {
                                    label: t('entity.album', { count: 2 }),
                                    value: LibraryItem.ALBUM,
                                },
                                {
                                    label: t('entity.artist', { count: 2 }),
                                    value: LibraryItem.ALBUM_ARTIST,
                                },
                            ]}
                            onChange={(val) => handleItemTypeChange(val as LibraryItem)}
                            size="sm"
                            value={itemType}
                        />
                    </FilterBar>
                    <FilterBar>
                        {itemType === LibraryItem.ALBUM && <AlbumListHeaderFilters />}
                        {itemType === LibraryItem.ALBUM_ARTIST && <AlbumArtistListHeaderFilters />}
                        {itemType === LibraryItem.SONG && <SongListHeaderFilters />}
                    </FilterBar>
                </>
            )}
        </Stack>
    );
};

const PlayButton = ({ itemType, query }: { itemType: LibraryItem; query: Record<string, any> }) => {
    return <LibraryHeaderBar.PlayButton itemType={itemType} listQuery={query} variant="filled" />;
};

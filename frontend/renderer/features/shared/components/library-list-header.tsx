import { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { isFilterValueSet, ListFiltersModal } from './list-filters';
import { ListRefreshButton } from './list-refresh-button';
import { ListSortByDropdown } from './list-sort-by-dropdown';
import { ListSortOrderToggleButton } from './list-sort-order-toggle-button';

import { useListContext } from '/@/renderer/context/list-context';
import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { GenreTarget, useGenreTarget, useSettingsStoreActions } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Divider } from '/@/shared/components/divider/divider';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { AlbumListSort, LibraryItem, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

interface Props {
    children: ReactNode;
    itemType: LibraryItem.ALBUM | LibraryItem.SONG;
    toggleGenreTarget?: boolean;
}

export function LibraryListHeader({ children, itemType, toggleGenreTarget }: Props) {
    const { pageKey } = useListContext();
    const listKey = pageKey as ItemListKey;
    const albums = useAlbumListFilters();
    const songs = useSongListFilters();
    const album = itemType === LibraryItem.ALBUM;
    const query = album ? albums.query : songs.query;
    const active =
        [
            query._custom,
            query.artistIds,
            query.favorite,
            query.genreIds,
            query.maxYear,
            query.minYear,
            query.searchTerm,
        ].some(isFilterValueSet) ||
        (album &&
            [albums.query.compilation, albums.query.hasRating, albums.query.isRecentlyPlayed].some(
                isFilterValueSet,
            ));
    const clear = () => {
        albums.clear();
        songs.clear();
    };
    return (
        <Flex justify="space-between">
            <Group gap="sm" w="100%">
                {toggleGenreTarget && <GenreTargetToggle clear={clear} />}
                <ListSortByDropdown
                    defaultSortByValue={album ? AlbumListSort.NAME : SongListSort.NAME}
                    itemType={itemType}
                    listKey={listKey}
                />
                <Divider orientation="vertical" />
                <ListSortOrderToggleButton defaultSortOrder={SortOrder.ASC} listKey={listKey} />
                <ListFiltersModal isActive={active} itemType={itemType} />
                <ListRefreshButton listKey={listKey} />
            </Group>
            <Group gap="sm" wrap="nowrap">
                {children}
            </Group>
        </Flex>
    );
}

function GenreTargetToggle({ clear }: { clear: () => void }) {
    const { t } = useTranslation();
    const target = useGenreTarget();
    const { setGenreBehavior } = useSettingsStoreActions();
    const album = target === GenreTarget.ALBUM;
    const toggle = () => {
        clear();
        setGenreBehavior(album ? GenreTarget.TRACK : GenreTarget.ALBUM);
    };
    return (
        <>
            <Button leftSection={<Icon icon="arrowLeftRight" />} onClick={toggle} variant="subtle">
                {album ? t('entity.album', { count: 2 }) : t('entity.track', { count: 2 })}
            </Button>
            <Divider orientation="vertical" />
        </>
    );
}

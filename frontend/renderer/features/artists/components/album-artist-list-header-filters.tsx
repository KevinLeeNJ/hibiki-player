import { useQuery } from '@tanstack/react-query';

import { ALBUM_ARTIST_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { sharedQueries } from '/@/renderer/features/shared/api/shared-api';
import { ListConfigMenu } from '/@/renderer/features/shared/components/list-config-menu';
import { ListDisplayTypeToggleButton } from '/@/renderer/features/shared/components/list-display-type-toggle-button';
import { ListRefreshButton } from '/@/renderer/features/shared/components/list-refresh-button';
import { ListSelectFilter } from '/@/renderer/features/shared/components/list-select-filter';
import { ListSortByDropdown } from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { ListSortOrderToggleButton } from '/@/renderer/features/shared/components/list-sort-order-toggle-button';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { useCurrentServer } from '/@/renderer/store';
import { Divider } from '/@/shared/components/divider/divider';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import {
    AlbumArtistListSort,
    ArtistListSort,
    LibraryItem,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export function AlbumArtistListHeaderFilters({ artist = false }: { artist?: boolean }) {
    const listKey = artist ? ItemListKey.ARTIST : ItemListKey.ALBUM_ARTIST;
    return (
        <Flex justify="space-between">
            <Group gap="sm" w="100%">
                <ListSortByDropdown
                    defaultSortByValue={artist ? ArtistListSort.NAME : AlbumArtistListSort.NAME}
                    itemType={artist ? LibraryItem.ARTIST : LibraryItem.ALBUM_ARTIST}
                    listKey={listKey}
                />
                <Divider orientation="vertical" />
                <ListSortOrderToggleButton defaultSortOrder={SortOrder.ASC} listKey={listKey} />
                {artist && <ArtistRoles />}
                <ListRefreshButton listKey={listKey} />
            </Group>
            <Group gap="sm" wrap="nowrap">
                <ListDisplayTypeToggleButton listKey={listKey} />
                <ListConfigMenu listKey={listKey} tableColumnsData={ALBUM_ARTIST_TABLE_COLUMNS} />
            </Group>
        </Flex>
    );
}
function ArtistRoles() {
    const server = useCurrentServer();
    const { data } = useQuery(sharedQueries.roles({ query: {}, serverId: server.id }));
    return data?.length ? (
        <>
            <Divider orientation="vertical" />
            <ListSelectFilter
                data={data}
                filterKey={FILTER_KEYS.ARTIST.ROLE}
                listKey={ItemListKey.ARTIST}
            />
        </>
    ) : null;
}

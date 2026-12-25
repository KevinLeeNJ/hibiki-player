import { useTranslation } from 'react-i18next';

import { useAlbumArtistListFilters } from '../hooks/use-album-artist-list-filters';
import { AlbumArtistListHeaderFilters } from './album-artist-list-header-filters';

import { useIsFetchingItemListCount } from '/@/renderer/components/item-list/helpers/use-is-fetching-item-list';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { useListContext } from '/@/renderer/context/list-context';
import { useArtistListFilters } from '/@/renderer/features/artists/hooks/use-artist-list-filters';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { ListSearchInput } from '/@/renderer/features/shared/components/list-search-input';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { LibraryItem } from '/@/shared/types/domain-types';

export function AlbumArtistListHeader() {
    const { t } = useTranslation();
    const { query } = useAlbumArtistListFilters();
    return (
        <ArtistHeader
            itemType={LibraryItem.ALBUM_ARTIST}
            query={query}
            title={t('page.albumArtistList.title')}
        />
    );
}

export function ArtistListHeader() {
    const { t } = useTranslation();
    const { query } = useArtistListFilters();
    return (
        <ArtistHeader
            itemType={LibraryItem.ARTIST}
            query={query}
            title={t('entity.artist', { count: 2 })}
        />
    );
}

function ArtistHeader({
    itemType,
    query,
    title,
}: {
    itemType: LibraryItem.ALBUM_ARTIST | LibraryItem.ARTIST;
    query: object;
    title: string;
}) {
    const { itemCount } = useListContext();
    const loading = useIsFetchingItemListCount({ itemType });
    return (
        <Stack gap={0}>
            <PageHeader>
                <LibraryHeaderBar ignoreMaxWidth>
                    <LibraryHeaderBar.PlayButton itemType={itemType} listQuery={query} />
                    <LibraryHeaderBar.Title>{title}</LibraryHeaderBar.Title>
                    <LibraryHeaderBar.Badge isLoading={loading}>{itemCount}</LibraryHeaderBar.Badge>
                </LibraryHeaderBar>
                <Group>
                    <ListSearchInput />
                </Group>
            </PageHeader>
            <FilterBar>
                <AlbumArtistListHeaderFilters artist={itemType === LibraryItem.ARTIST} />
            </FilterBar>
        </Stack>
    );
}

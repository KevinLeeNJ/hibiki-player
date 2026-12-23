import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import {
    YearRangeFilter,
    YesNoFilter,
} from '/@/renderer/features/shared/components/library-filter-fields';
import {
    ArtistFilter,
    artistFilterQuery,
    GenreFilter,
    LibraryFilterProps,
    useGenreFilterQuery,
} from '/@/renderer/features/shared/components/library-filter-selects';
import { TagFilters } from '/@/renderer/features/shared/components/tag-filter';
import { useCurrentServerId } from '/@/renderer/store';
import { Divider } from '/@/shared/components/divider/divider';
import { Stack } from '/@/shared/components/stack/stack';
import { LibraryItem } from '/@/shared/types/domain-types';

export function JellyfinAlbumFilters({
    disableArtistFilter,
    disableGenreFilter,
}: LibraryFilterProps) {
    const { t } = useTranslation();
    const filters = useAlbumListFilters();
    const { query } = filters;
    const serverId = useCurrentServerId();
    const genres = useGenreFilterQuery();
    const artists = useQuery(artistFilterQuery(serverId));
    return (
        <Stack px="md" py="md">
            <YesNoFilter
                label={t('filter.isFavorited')}
                onChange={filters.setFavorite}
                value={query.favorite}
            />
            {!!query.artistIds?.length && (
                <YesNoFilter
                    label={t('filter.isCompilation')}
                    onChange={filters.setCompilation}
                    value={query.compilation}
                />
            )}
            {!disableArtistFilter && (
                <>
                    <Divider my="md" />
                    <ArtistFilter
                        data={artists.data}
                        displayCountType="album"
                        isLoading={artists.isFetching}
                        onChange={filters.setAlbumArtist}
                        value={query.artistIds}
                        withDominantColor
                    />
                </>
            )}
            {!disableGenreFilter && (
                <>
                    <Divider my="md" />
                    <GenreFilter
                        data={genres.data}
                        displayCountType="album"
                        isLoading={genres.isFetching}
                        onChange={filters.setGenreId}
                        value={query.genreIds}
                    />
                </>
            )}
            <Divider my="md" />
            <YearRangeFilter server="jellyfin" {...filters} />
            <TagFilters query={query} setCustom={filters.setCustom} type={LibraryItem.ALBUM} />
        </Stack>
    );
}

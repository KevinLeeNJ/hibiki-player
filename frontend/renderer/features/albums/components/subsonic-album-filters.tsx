import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import {
    ToggleFilter,
    YearRangeFilter,
} from '/@/renderer/features/shared/components/library-filter-fields';
import {
    ArtistFilter,
    artistFilterQuery,
    GenreFilter,
    LibraryFilterProps,
    useGenreFilterQuery,
} from '/@/renderer/features/shared/components/library-filter-selects';
import { useCurrentServerId } from '/@/renderer/store';
import { Divider } from '/@/shared/components/divider/divider';
import { Stack } from '/@/shared/components/stack/stack';

export function SubsonicAlbumFilters({
    disableArtistFilter,
    disableGenreFilter,
}: LibraryFilterProps) {
    const { t } = useTranslation();
    const filters = useAlbumListFilters();
    const { query } = filters;
    const serverId = useCurrentServerId();
    const genres = useGenreFilterQuery();
    const artists = useSuspenseQuery(artistFilterQuery(serverId));
    const favorite = query.favorite === true;
    const hasArtist = !!query.artistIds?.length;
    const hasGenre = !!query.genreIds?.length;
    const hasYear = query.minYear !== undefined || query.maxYear !== undefined;
    const artistDisabled = favorite || hasGenre || hasYear;
    return (
        <Stack px="md" py="md">
            <ToggleFilter
                disabled={hasArtist || hasGenre || hasYear}
                label={t('filter.isFavorited')}
                onChange={filters.setFavorite}
                value={query.favorite}
            />
            {!disableArtistFilter && (
                <>
                    <Divider my="md" />
                    <ArtistFilter
                        data={artists.data}
                        disabled={artistDisabled}
                        displayCountType="album"
                        isLoading={artists.isFetching}
                        onChange={(ids) => {
                            if (!artistDisabled || ids === null) filters.setAlbumArtist(ids);
                        }}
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
                        disabled={favorite || hasArtist || hasYear}
                        displayCountType="album"
                        fixedSingle
                        isLoading={genres.isFetching}
                        onChange={filters.setGenreId}
                        value={query.genreIds}
                    />
                </>
            )}
            <Divider my="md" />
            <YearRangeFilter
                disabled={favorite || hasArtist || hasGenre}
                server="subsonic"
                {...filters}
            />
        </Stack>
    );
}

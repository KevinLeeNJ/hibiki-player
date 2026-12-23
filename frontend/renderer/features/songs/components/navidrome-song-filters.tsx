import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import {
    BooleanSegmentFilter,
    ExactYearFilter,
} from '/@/renderer/features/shared/components/library-filter-fields';
import {
    ArtistFilter,
    artistFilterQuery,
    GenreFilter,
    LibraryFilterProps,
    useGenreFilterQuery,
} from '/@/renderer/features/shared/components/library-filter-selects';
import { TagFilters } from '/@/renderer/features/shared/components/tag-filter';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { useCurrentServer } from '/@/renderer/store';
import { hasFeature } from '/@/shared/api/utils';
import { Divider } from '/@/shared/components/divider/divider';
import { Stack } from '/@/shared/components/stack/stack';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

export function NavidromeSongFilters({
    disableArtistFilter,
    disableGenreFilter,
}: LibraryFilterProps) {
    const { t } = useTranslation();
    const filters = useSongListFilters();
    const { query } = filters;
    const server = useCurrentServer();
    const serverId = server.id;
    const genres = useGenreFilterQuery();
    const artists = useSuspenseQuery(artistFilterQuery(serverId));
    return (
        <Stack px="md" py="md">
            <BooleanSegmentFilter
                label={t('filter.isFavorited')}
                onChange={filters.setFavorite}
                value={query.favorite}
            />
            {hasFeature(server, ServerFeature.TRACK_YES_NO_RATING_FILTER) && (
                <>
                    <Divider my="md" />
                    <BooleanSegmentFilter
                        label={t('filter.isRated')}
                        onChange={filters.setHasRating}
                        value={query.hasRating}
                    />
                </>
            )}
            {!disableArtistFilter && (
                <>
                    <Divider my="md" />
                    <ArtistFilter
                        data={artists.data}
                        displayCountType="song"
                        onChange={(ids) => filters.setArtistIds(ids?.length ? ids : null)}
                        value={query.artistIds}
                        withDominantColor
                    />
                </>
            )}
            {!disableGenreFilter && (
                <GenreFilter
                    data={genres.data}
                    displayCountType="song"
                    isLoading={genres.isFetching}
                    onChange={filters.setGenreId}
                    value={query.genreIds}
                />
            )}
            <ExactYearFilter {...filters} />
            <TagFilters query={query} setCustom={filters.setCustom} type={LibraryItem.SONG} />
        </Stack>
    );
}

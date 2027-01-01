import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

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
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { useCurrentServerId } from '/@/renderer/store';
import { Divider } from '/@/shared/components/divider/divider';
import { Stack } from '/@/shared/components/stack/stack';
import { LibraryItem } from '/@/shared/types/domain-types';

export function JellyfinSongFilters({
    disableArtistFilter,
    disableGenreFilter,
}: LibraryFilterProps) {
    const { t } = useTranslation();
    const filters = useSongListFilters();
    const { query } = filters;
    const serverId = useCurrentServerId();
    const genres = useGenreFilterQuery();
    const artists = useSuspenseQuery(artistFilterQuery(serverId));

    const setGenres = (ids: null | string[]) =>
        filters.setCustom((previous) => {
            if (ids?.length)
                return { ...previous, GenreIds: ids.join(','), IncludeItemTypes: 'Audio' };
            const next = { ...previous };
            delete next.GenreIds;
            delete next.IncludeItemTypes;
            return next;
        });
    return (
        <Stack px="md" py="md">
            <YesNoFilter
                label={t('filter.isFavorited')}
                onChange={filters.setFavorite}
                value={query.favorite}
            />
            {!disableArtistFilter && (
                <>
                    <Divider my="md" />
                    <ArtistFilter
                        data={artists.data}
                        displayCountType="song"
                        onChange={(ids) => filters.setArtistIds(ids?.length ? ids : null)}
                        value={query.artistIds}
                    />
                </>
            )}
            {!disableGenreFilter && (
                <>
                    <Divider my="md" />
                    <GenreFilter
                        data={genres.data}
                        displayCountType="song"
                        isLoading={genres.isFetching}
                        onChange={setGenres}
                        value={query._custom?.GenreIds?.split(',')}
                    />
                </>
            )}
            <Divider my="md" />
            <YearRangeFilter server="jellyfin" {...filters} />
            <TagFilters query={query} setCustom={filters.setCustom} type={LibraryItem.SONG} />
        </Stack>
    );
}

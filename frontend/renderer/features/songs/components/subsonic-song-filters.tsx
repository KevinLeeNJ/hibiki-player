import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useGenreList } from '/@/renderer/features/genres/api/genres-api';
import { ToggleFilter } from '/@/renderer/features/shared/components/library-filter-fields';
import {
    ArtistFilter,
    artistFilterQuery,
    GenreFilter,
    LibraryFilterProps,
} from '/@/renderer/features/shared/components/library-filter-selects';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { useCurrentServerId } from '/@/renderer/store';
import { Divider } from '/@/shared/components/divider/divider';
import { Stack } from '/@/shared/components/stack/stack';

export function SubsonicSongFilters({
    disableArtistFilter,
    disableGenreFilter,
}: LibraryFilterProps) {
    const { t } = useTranslation();
    const filters = useSongListFilters();
    const { query } = filters;
    const serverId = useCurrentServerId();
    const genres = useGenreList();
    const artists = useSuspenseQuery(artistFilterQuery(serverId));
    const favorite = query.favorite === true;
    const hasArtist = !!query.artistIds?.length;
    const hasGenre = !!query.genreIds?.length;
    const artistDisabled = favorite || hasGenre;
    return (
        <Stack px="md" py="md">
            <ToggleFilter
                disabled={hasArtist || hasGenre}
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
                        displayCountType="song"
                        fixedSingle
                        isLoading={artists.isFetching}
                        onChange={(ids) => {
                            if (!artistDisabled || ids === null) filters.setArtistIds(ids);
                        }}
                        value={query.artistIds}
                    />
                </>
            )}
            {!disableGenreFilter && (
                <>
                    <Divider my="md" />
                    <GenreFilter
                        data={genres.data}
                        disabled={favorite || hasArtist}
                        displayCountType="song"
                        fixedSingle
                        isLoading={genres.isFetching}
                        onChange={filters.setGenreId}
                        value={query.genreIds}
                    />
                </>
            )}
        </Stack>
    );
}

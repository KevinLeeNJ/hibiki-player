import { useSuspenseQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { applyClientSideSongFilters, SongFacet, songFilterOptions } from '../song-filters';

import { getItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { usePlaylistSongListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-song-list-filters';
import { BooleanSegmentFilter } from '/@/renderer/features/shared/components/library-filter-fields';
import {
    ArtistMultiSelectRow,
    GenreMultiSelectRow,
} from '/@/renderer/features/shared/components/multi-select-rows';
import { useCurrentServer } from '/@/renderer/store';
import { useAppStore, useAppStoreActions } from '/@/renderer/store/app.store';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { VirtualMultiSelect } from '/@/shared/components/multi-select/virtual-multi-select';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { useDebouncedCallback } from '/@/shared/hooks/use-debounced-callback';
import { LibraryItem, Song } from '/@/shared/types/domain-types';

type Filters = ReturnType<typeof usePlaylistSongListFilters>;
type Match = 'and' | 'or';
type Mode = 'multi' | 'single';

interface PlaylistFacetProps extends SelectionProps {
    facet: SongFacet;
    filtered: Song[];
    query: Filters['query'];
    songs: Song[];
}

interface SelectionProps {
    label: string;
    match?: Match;
    mode: Mode;
    onChange: (ids: null | string[]) => void;
    onMatch: (value: Match) => void;
    onMode: (value: Mode) => void;
    value?: string[];
}

export function ClientSideSongFilters() {
    const { t } = useTranslation();
    const { playlistId } = useParams() as { playlistId: string };
    const server = useCurrentServer();
    const filters = usePlaylistSongListFilters();
    const { data } = useSuspenseQuery(
        playlistsQueries.songList({ query: { id: playlistId }, serverId: server?.id }),
    );
    return (
        <Stack px="md" py="md">
            <BooleanSegmentFilter
                label={t('filter.isFavorited')}
                onChange={filters.setFavorite}
                value={filters.query.favorite}
            />
            <Stack gap="xs" mt="md">
                <BooleanSegmentFilter
                    label={t('filter.isRated')}
                    onChange={filters.setHasRating}
                    value={filters.query.hasRating}
                />
            </Stack>
            <PlaylistSelections filters={filters} songs={data?.items ?? []} />
            <Divider my="md" />
            <PlaylistYears {...filters} />
        </Stack>
    );
}

function PlaylistFacet({ facet, filtered, query, songs, ...selection }: PlaylistFacetProps) {
    const { mode, onChange, value } = selection;
    const options = useMemo(
        () =>
            songFilterOptions(songs, filtered, query, facet, mode).map((option) => ({
                ...option,
                albumCount: null as null | number,
                imageUrl:
                    facet === 'genres'
                        ? undefined
                        : (option.imageUrl ??
                          getItemImageUrl({
                              id: option.value,
                              itemType:
                                  facet === 'artists'
                                      ? LibraryItem.ARTIST
                                      : LibraryItem.ALBUM_ARTIST,
                              type: 'table',
                          })),
            })),
        [facet, filtered, mode, query, songs],
    );
    return (
        <>
            <Divider my="md" />
            <VirtualMultiSelect
                displayCountType="song"
                height={facet === 'genres' ? 220 : 300}
                label={<SelectionLabel {...selection} />}
                onChange={(ids) => onChange(ids?.length ? ids : null)}
                options={options}
                RowComponent={facet === 'genres' ? GenreMultiSelectRow : ArtistMultiSelectRow}
                singleSelect={mode === 'single'}
                value={value ?? []}
            />
        </>
    );
}

function PlaylistSelections({ filters, songs }: { filters: Filters; songs: Song[] }) {
    const { t } = useTranslation();
    const { query } = filters;
    const actions = useAppStoreActions();
    const artists = useAppStore((state) => state.artistSelectMode);
    const albumArtists = useAppStore((state) => state.albumArtistSelectMode);
    const genres = useAppStore((state) => state.genreSelectMode);
    const filtered = useMemo(() => applyClientSideSongFilters(songs, query), [songs, query]);
    const data = { filtered, query, songs };
    return (
        <>
            <PlaylistFacet
                {...data}
                facet="artists"
                label={t('entity.artist', { count: 2 })}
                match={query.artistIdsMode}
                mode={artists}
                onChange={filters.setArtistIds}
                onMatch={filters.setArtistIdsMode}
                onMode={actions.setArtistSelectMode}
                value={query.artistIds}
            />
            <PlaylistFacet
                {...data}
                facet="albumArtists"
                label={t('entity.albumArtist', { count: 2 })}
                match={query.albumArtistIdsMode}
                mode={albumArtists}
                onChange={filters.setAlbumArtistIds}
                onMatch={filters.setAlbumArtistIdsMode}
                onMode={actions.setAlbumArtistSelectMode}
                value={query.albumArtistIds}
            />
            <PlaylistFacet
                {...data}
                facet="genres"
                label={t('entity.genre', { count: 2 })}
                match={query.genreIdsMode}
                mode={genres}
                onChange={filters.setGenreId}
                onMatch={filters.setGenreIdsMode}
                onMode={actions.setGenreSelectMode}
                value={query.genreIds}
            />
        </>
    );
}

function PlaylistYears({ query, setMaxYear, setMinYear }: Filters) {
    const { t } = useTranslation();
    const update = (setter: Filters['setMinYear']) => (next: number | string) => {
        const year = Number(next);
        setter(Number.isFinite(year) && year > 0 ? year : null);
    };
    const onMin = useDebouncedCallback(update(setMinYear), 300);
    const onMax = useDebouncedCallback(update(setMaxYear), 300);
    const input = { hideControls: false, max: 5000, min: 0, style: { flex: 1 } };
    return (
        <Group gap="sm" wrap="nowrap">
            <NumberInput
                {...input}
                label={t('filter.fromYear')}
                onChange={onMin}
                value={query.minYear ?? ''}
            />
            <NumberInput
                {...input}
                label={t('filter.toYear')}
                onChange={onMax}
                value={query.maxYear ?? ''}
            />
        </Group>
    );
}

function SelectionLabel({ label, match, mode, onChange, onMatch, onMode, value }: SelectionProps) {
    const { t } = useTranslation();
    const changeMode = (next: string) => {
        onMode(next === 'single' ? 'single' : 'multi');
        if (next === 'single' && value && value.length > 1) onChange([value[0]]);
    };
    return (
        <Group gap="xs" justify="space-between" w="100%">
            <Text fw={500} size="sm">
                {label}
            </Text>
            <Group gap="xs">
                {mode === 'multi' && (
                    <SegmentedControl
                        data={[
                            { label: t('filter.matchAnd'), value: 'and' },
                            { label: t('filter.matchOr'), value: 'or' },
                        ]}
                        onChange={(next) => onMatch(next === 'or' ? 'or' : 'and')}
                        size="xs"
                        value={match ?? 'and'}
                    />
                )}
                <SegmentedControl
                    data={[
                        { label: t('common.filter_single'), value: 'single' },
                        { label: t('common.filter_multiple'), value: 'multi' },
                    ]}
                    onChange={changeMode}
                    size="xs"
                    value={mode}
                />
            </Group>
        </Group>
    );
}

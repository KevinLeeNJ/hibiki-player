import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { ArtistMultiSelectRow, GenreMultiSelectRow } from './multi-select-rows';

import { getItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { genresQueries } from '/@/renderer/features/genres/api/genres-api';
import { useCurrentServerId } from '/@/renderer/store';
import { useAppStore, useAppStoreActions } from '/@/renderer/store/app.store';
import { Group } from '/@/shared/components/group/group';
import { VirtualMultiSelect } from '/@/shared/components/multi-select/virtual-multi-select';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Text } from '/@/shared/components/text/text';
import {
    AlbumArtistListResponse,
    AlbumArtistListSort,
    GenreListResponse,
    GenreListSort,
    LibraryItem,
    SortOrder,
} from '/@/shared/types/domain-types';

export interface LibraryFilterProps {
    disableArtistFilter?: boolean;
    disableGenreFilter?: boolean;
}

interface SelectProps<T> {
    data?: T;
    disabled?: boolean;
    displayCountType: 'album' | 'song';
    fixedSingle?: boolean;
    isLoading?: boolean;
    onChange: (value: null | string[]) => void;
    value?: string[];
}

const options = { gcTime: 120000, staleTime: 60000 };

export const artistFilterQuery = (serverId: string) =>
    artistsQueries.albumArtistList({
        options,
        query: { sortBy: AlbumArtistListSort.NAME, sortOrder: SortOrder.ASC, startIndex: 0 },
        serverId,
    });

type Mode = 'multi' | 'single';

export function ArtistFilter({
    data,
    fixedSingle,
    withDominantColor,
    ...props
}: SelectProps<AlbumArtistListResponse> & { withDominantColor?: boolean }) {
    const selection = useSelection('artist', { ...props, fixedSingle });
    const items = data?.items;
    const artists = useMemo(
        () =>
            items?.map((artist) => ({
                albumCount: artist.albumCount,
                blurHash: artist.blurHash,
                dominantColor: withDominantColor ? artist.dominantColor : undefined,
                imageUrl: getItemImageUrl({
                    id: artist.id,
                    itemType: LibraryItem.ARTIST,
                    type: 'table',
                }),
                label: artist.name,
                songCount: artist.songCount,
                thumbHash: artist.thumbHash,
                value: artist.id,
            })) ?? [],
        [items, withDominantColor],
    );
    return (
        <VirtualMultiSelect
            {...props}
            {...selection}
            height={300}
            options={artists}
            RowComponent={ArtistMultiSelectRow}
        />
    );
}

export function GenreFilter({ data, fixedSingle, ...props }: SelectProps<GenreListResponse>) {
    const selection = useSelection('genre', { ...props, fixedSingle });
    const genres = useMemo(
        () =>
            data?.items.map((genre) => ({
                albumCount: genre.albumCount,
                label: genre.name,
                songCount: genre.songCount,
                value: genre.id,
            })) ?? [],
        [data],
    );
    return (
        <VirtualMultiSelect
            {...props}
            {...selection}
            height={220}
            onChange={(ids) => {
                if (props.disabled && ids?.length) return;
                props.onChange(ids?.length ? (fixedSingle ? [ids[0]] : ids) : null);
            }}
            options={genres}
            RowComponent={GenreMultiSelectRow}
        />
    );
}

export function useGenreFilterQuery() {
    const serverId = useCurrentServerId();
    return useQuery(
        genresQueries.list({
            options,
            query: { sortBy: GenreListSort.NAME, sortOrder: SortOrder.ASC, startIndex: 0 },
            serverId,
        }),
    );
}

function useSelection(kind: 'artist' | 'genre', props: Omit<SelectProps<unknown>, 'data'>) {
    const { t } = useTranslation();
    const { disabled, fixedSingle, onChange, value = [] } = props;
    const mode = useAppStore((state) =>
        kind === 'artist' ? state.artistSelectMode : state.genreSelectMode,
    );
    const { setArtistSelectMode, setGenreSelectMode } = useAppStoreActions();
    const setMode = kind === 'artist' ? setArtistSelectMode : setGenreSelectMode;
    const text = (
        <Text fw={500} size="sm">
            {kind === 'artist'
                ? t('entity.artist', { count: 2 })
                : t('entity.genre', { count: fixedSingle ? 1 : 2 })}
        </Text>
    );
    const changeMode = (next: Mode) => {
        setMode(next);
        if (next === 'single' && value.length > 1) onChange([value[0]]);
    };
    const label = fixedSingle ? (
        text
    ) : (
        <Group gap="xs" justify="space-between" w="100%">
            {text}
            <SegmentedControl
                data={[
                    { label: t('common.filter_single'), value: 'single' },
                    { label: t('common.filter_multiple'), value: 'multi' },
                ]}
                disabled={disabled}
                onChange={(next) => changeMode(next === 'single' ? 'single' : 'multi')}
                size="xs"
                value={mode}
            />
        </Group>
    );
    return { label, singleSelect: fixedSingle || mode === 'single', value };
}

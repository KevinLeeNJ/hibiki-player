import { useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { useSearchTermFilter } from './use-search-term-filter';
import { useSortByFilter } from './use-sort-by-filter';
import { useSortOrderFilter } from './use-sort-order-filter';

import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import {
    parseArrayParam,
    parseBooleanParam,
    parseCustomFiltersParam,
    parseIntParam,
    setJsonSearchParam,
    setSearchParam,
} from '/@/renderer/utils/query-params';
import { runInUrlTransition } from '/@/renderer/utils/url-transition';
import { SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

type Custom = null | Record<string, any>;
const { SHARED, SONG } = FILTER_KEYS;
const commonKeys = [
    SONG._CUSTOM,
    SONG.ARTIST_IDS,
    SONG.FAVORITE,
    SONG.GENRE_ID,
    SONG.HAS_RATING,
    SONG.MAX_YEAR,
    SONG.MIN_YEAR,
];

export function useLibraryListFilters<T extends string>(listKey: ItemListKey, defaultSort: T) {
    const { sortBy } = useSortByFilter<T>(defaultSort, listKey);
    const { sortOrder } = useSortOrderFilter(SortOrder.ASC, listKey);
    const { searchTerm, setSearchTerm } = useSearchTermFilter('');
    const [params, setParams] = useSearchParams();
    const actions = useMemo(() => filterActions(setParams), [setParams]);
    const query = useMemo(
        () => ({
            [SHARED.SEARCH_TERM]: searchTerm ?? undefined,
            [SHARED.SORT_BY]: sortBy ?? undefined,
            [SHARED.SORT_ORDER]: sortOrder ?? undefined,
            [SONG._CUSTOM]: parseCustomFiltersParam(params, SONG._CUSTOM),
            [SONG.ARTIST_IDS]: parseArrayParam(params, SONG.ARTIST_IDS),
            [SONG.FAVORITE]: parseBooleanParam(params, SONG.FAVORITE),
            [SONG.GENRE_ID]: parseArrayParam(params, SONG.GENRE_ID),
            [SONG.HAS_RATING]: parseBooleanParam(params, SONG.HAS_RATING),
            [SONG.MAX_YEAR]: parseIntParam(params, SONG.MAX_YEAR),
            [SONG.MIN_YEAR]: parseIntParam(params, SONG.MIN_YEAR),
        }),
        [params, searchTerm, sortBy, sortOrder],
    );
    return { actions, params, query, setSearchTerm };
}

function filterActions(setParams: ReturnType<typeof useSearchParams>[1]) {
    const change = (update: (params: URLSearchParams) => URLSearchParams) =>
        runInUrlTransition(() => setParams(update, { replace: true }));
    const setter =
        <T extends boolean | number | string[]>(key: string) =>
        (value: null | T) =>
            change((params) => setSearchParam(params, key, value));
    const clear =
        (...extra: string[]) =>
        () =>
            change((params) => {
                const next = new URLSearchParams(params);
                for (const key of [...commonKeys, ...extra]) next.delete(key);
                return next;
            });
    const setCustom = (value: ((prev: Custom) => Custom) | Custom) =>
        change((params) => {
            const next =
                typeof value === 'function'
                    ? value(parseCustomFiltersParam(params, SONG._CUSTOM) ?? null)
                    : value;
            const custom = next && Object.keys(next).length ? next : null;
            return setJsonSearchParam(params, SONG._CUSTOM, custom);
        });
    const mergeCustom = (value: Custom) =>
        change((params) => {
            const next = { ...parseCustomFiltersParam(params, SONG._CUSTOM), ...value };
            const entries = Object.entries(next).filter(([, field]) => field != null);
            return setJsonSearchParam(params, SONG._CUSTOM, Object.fromEntries(entries));
        });

    return {
        clear,
        common: {
            setArtistIds: setter<string[]>(SONG.ARTIST_IDS),
            setFavorite: setter<boolean>(SONG.FAVORITE),
            setGenreId: setter<string[]>(SONG.GENRE_ID),
            setHasRating: setter<boolean>(SONG.HAS_RATING),
            setMaxYear: setter<number>(SONG.MAX_YEAR),
            setMinYear: setter<number>(SONG.MIN_YEAR),
        },
        mergeCustom,
        setCustom,
        setter,
    };
}

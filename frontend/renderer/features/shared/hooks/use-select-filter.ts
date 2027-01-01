import { useSearchParams } from 'react-router';

import { useListFilterPersistence } from '/@/renderer/features/shared/hooks/use-list-filter-persistence';
import { useCurrentServer } from '/@/renderer/store';
import { parseStringParam, setSearchParam } from '/@/renderer/utils/query-params';
import { ItemListKey } from '/@/shared/types/types';

export const useSelectFilter = (
    filterKey: string,
    defaultValue: null | string,
    listKey: ItemListKey,
) => {
    const server = useCurrentServer();
    const { getFilter, setFilter } = useListFilterPersistence(server.id, listKey);
    const [searchParams, setSearchParams] = useSearchParams();

    const value =
        parseStringParam(searchParams, filterKey) ??
        getFilter(filterKey) ??
        defaultValue ??
        undefined;
    const handleSetValue = (newValue: string) => {
        setSearchParams((prev) => setSearchParam(prev, filterKey, newValue), { replace: true });
        setFilter(filterKey, newValue);
    };

    return {
        [filterKey]: value,
        setValue: handleSetValue,
        value,
    };
};

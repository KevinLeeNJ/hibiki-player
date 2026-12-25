import { useSelectFilter } from './use-select-filter';

import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { runInUrlTransition } from '/@/renderer/utils/url-transition';
import { ItemListKey } from '/@/shared/types/types';

export const useSortByFilter = <TSortBy>(defaultValue: string, listKey: ItemListKey) => {
    const { setValue, value } = useSelectFilter(FILTER_KEYS.SHARED.SORT_BY, defaultValue, listKey);
    return {
        setSortBy: (next: string) => runInUrlTransition(() => setValue(next)),
        sortBy: value as TSortBy,
    };
};

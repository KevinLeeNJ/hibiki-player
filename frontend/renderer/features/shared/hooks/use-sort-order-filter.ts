import { useSelectFilter } from './use-select-filter';

import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { runInUrlTransition } from '/@/renderer/utils/url-transition';
import { SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export const useSortOrderFilter = (defaultValue: null | string, listKey: ItemListKey) => {
    const { setValue, value } = useSelectFilter(
        FILTER_KEYS.SHARED.SORT_ORDER,
        defaultValue,
        listKey,
    );
    return {
        setSortOrder: (next: SortOrder) => runInUrlTransition(() => setValue(next)),
        sortOrder: value as SortOrder,
    };
};

import { useTranslation } from 'react-i18next';

import { Badge } from '/@/shared/components/badge/badge';
import { Group } from '/@/shared/components/group/group';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Slider } from '/@/shared/components/slider/slider';
import { ListPaginationType } from '/@/shared/types/types';

type Pagination = { itemsPerPage: number; pagination: ListPaginationType };
type Size = 'compact' | 'default' | 'large';
const pageSizes = [25, 50, 100, 150, 200, 250, 300, 400, 500].map((value) => ({ value }));

export function ListSizeControl({
    onChange,
    value = 'default',
}: {
    onChange: (size: Size) => void;
    value?: Size;
}) {
    const { t } = useTranslation();
    return (
        <SegmentedControl
            data={[
                { label: t('table.config.general.size_compact'), value: 'compact' },
                { label: t('table.config.general.size_default'), value: 'default' },
                { label: t('table.config.general.size_large'), value: 'large' },
            ]}
            onChange={(next) => onChange(next as Size)}
            size="sm"
            value={value}
            w="100%"
        />
    );
}

export function paginationOptions(
    t: ReturnType<typeof useTranslation>['t'],
    { itemsPerPage, pagination }: Pagination,
    update: (patch: Partial<Pagination>) => void,
) {
    return [
        {
            component: (
                <SegmentedControl
                    data={[
                        {
                            label: t('table.config.general.pagination_infinite'),
                            value: ListPaginationType.INFINITE,
                        },
                        {
                            label: t('table.config.general.pagination_paginate'),
                            value: ListPaginationType.PAGINATED,
                        },
                    ]}
                    onChange={(value) => update({ pagination: value as ListPaginationType })}
                    size="sm"
                    value={pagination}
                    w="100%"
                />
            ),
            id: 'pagination',
            label: t('table.config.general.pagination'),
        },
        {
            component: (
                <Slider
                    defaultValue={itemsPerPage}
                    marks={pageSizes}
                    max={500}
                    min={25}
                    onChangeEnd={(value) => update({ itemsPerPage: value })}
                    restrictToMarks
                    w="100%"
                />
            ),
            id: 'itemsPerPage',
            label: (
                <Group>
                    {t('table.config.general.pagination_itemsPerPage')}
                    <Badge>{itemsPerPage}</Badge>
                </Group>
            ),
        },
    ];
}

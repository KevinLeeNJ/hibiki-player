import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { ListSizeControl, paginationOptions } from './list-display-options';
import { ListFieldConfig } from './list-field-config';

import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import {
    DataGridProps,
    ItemListSettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Badge } from '/@/shared/components/badge/badge';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Group } from '/@/shared/components/group/group';
import { Slider } from '/@/shared/components/slider/slider';
import { ItemListKey } from '/@/shared/types/types';

const gaps = ['xs', 'sm', 'md', 'lg', 'xl'] as const;

type GridConfigProps = {
    extraOptions?: {
        component: React.ReactNode;
        id: string;
        label: string;
    }[];
    gridRowsData: { label: string; value: string }[];
    listKey: ItemListKey;
    optionsConfig?: {
        [key: string]: {
            disabled?: boolean;
            hidden?: boolean;
        };
    };
    section: 'columns' | 'general';
};

export const GridConfig = ({
    extraOptions,
    gridRowsData,
    listKey,
    optionsConfig,
    section,
}: GridConfigProps) => {
    const { t } = useTranslation();

    const list = useSettingsStore((state) => state.lists[listKey]) as ItemListSettings;
    const grid = list.grid as DataGridProps;
    const { setList } = useSettingsStoreActions();

    const options = useMemo(() => {
        const gapIndex = gaps.indexOf(grid.itemGap);
        const changeGap = (delta: number) =>
            setList(listKey, { grid: { itemGap: gaps[gapIndex + delta] } });
        const allOptions = [
            ...paginationOptions(t, list, (patch) => setList(listKey, { ...list, ...patch })),
            {
                component: (
                    <Group gap="xs" grow w="100%">
                        <ActionIcon
                            disabled={grid.itemGap === 'xl'}
                            icon="arrowUp"
                            iconProps={{ size: 'lg' }}
                            onClick={() => changeGap(1)}
                            size="xs"
                        />
                        <ActionIcon
                            disabled={grid.itemGap === 'xs'}
                            icon="arrowDown"
                            iconProps={{ size: 'lg' }}
                            onClick={() => changeGap(-1)}
                            size="xs"
                        />
                    </Group>
                ),
                id: 'itemGap',
                label: (
                    <Group>
                        {t('table.config.general.gap')}
                        <Badge>{grid.itemGap}</Badge>
                    </Group>
                ),
            },
            {
                component: (
                    <Slider
                        defaultValue={grid.itemsPerRow}
                        max={20}
                        min={2}
                        onChangeEnd={(value) => setList(listKey, { grid: { itemsPerRow: value } })}
                        w="100%"
                    />
                ),
                id: 'itemsPerRow',
                label: (
                    <Group justify="space-between" w="100%" wrap="nowrap">
                        <Group>
                            {t('table.config.general.itemsPerRow')}
                            <Badge>{grid.itemsPerRow}</Badge>
                        </Group>
                        <Checkbox
                            checked={grid.itemsPerRowEnabled}
                            label={t('common.enable')}
                            onChange={(e) =>
                                setList(listKey, {
                                    grid: { itemsPerRowEnabled: e.target.checked },
                                })
                            }
                            pr="md"
                            size="xs"
                        />
                    </Group>
                ),
            },
            {
                component: (
                    <ListSizeControl
                        onChange={(size) => setList(listKey, { grid: { size } })}
                        value={grid.size}
                    />
                ),
                id: 'size',
                label: t('table.config.general.size'),
                size: 'sm',
            },

            ...(extraOptions || []),
        ];

        return allOptions.filter((option) => !optionsConfig?.[option.id]?.hidden);
    }, [list, t, grid, extraOptions, optionsConfig, setList, listKey]);

    return (
        <>
            {section === 'general' &&
                options.map((opt) => (
                    <SettingRow control={opt.component} key={opt.id} title={opt.label} />
                ))}
            {section === 'columns' && (
                <ListFieldConfig
                    data={gridRowsData}
                    mode="grid"
                    onChange={(rows) => setList(listKey, { grid: { rows } })}
                    value={grid.rows}
                />
            )}
        </>
    );
};

import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ListSizeControl, paginationOptions } from './list-display-options';
import { ListFieldConfig } from './list-field-config';

import { CollapsibleAdvanced } from '/@/renderer/features/settings/components/primitives/collapsible-advanced';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { AlbumGroupMetadataConfig } from '/@/renderer/features/shared/components/album-group-metadata-config';
import { ListConfigBooleanControl } from '/@/renderer/features/shared/components/list-config-menu';
import {
    type DataTableProps,
    ItemListSettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Text } from '/@/shared/components/text/text';
import { ItemListKey, TableColumn } from '/@/shared/types/types';

interface TableConfigProps {
    enablePinColumnButtons?: boolean;
    extraOptions?: {
        component: React.ReactNode;
        id: string;
        label: string;
    }[];
    listKey: ItemListKey;
    optionsConfig?: {
        [key: string]: {
            disabled?: boolean;
            hidden?: boolean;
        };
    };
    section: 'columns' | 'general';
    tableColumnsData: { label: string; value: string }[];
    tableKey?: 'detail' | 'main';
}

export const TableConfig = ({
    enablePinColumnButtons = true,
    extraOptions,
    listKey,
    optionsConfig,
    section,
    tableColumnsData,
    tableKey = 'main',
}: TableConfigProps) => {
    const { t } = useTranslation();

    const list = useSettingsStore((state) => state.lists[listKey]) as ItemListSettings;
    const albumGroupImageSize = useSettingsStore((state) => state.general.albumGroupImageSize);
    const albumGroupShowFavoriteRating = useSettingsStore(
        (state) => state.general.albumGroupShowFavoriteRating,
    );
    const albumGroupVerticalLayout = useSettingsStore(
        (state) => state.general.albumGroupVerticalLayout,
    );
    const { setList, setSettings } = useSettingsStoreActions();
    const [albumGroupOpen, setAlbumGroupOpen] = useState(false);

    const table = tableKey === 'detail' ? (list?.detail ?? list?.table) : list?.table;

    const hasAlbumGroupColumn = useMemo(
        () => table.columns.some((column) => column.id === TableColumn.ALBUM_GROUP),
        [table.columns],
    );

    const setTableUpdate = useCallback(
        (patch: Partial<DataTableProps>) => {
            if (tableKey === 'detail') {
                setList(listKey, { detail: patch } as Parameters<
                    ReturnType<typeof useSettingsStoreActions>['setList']
                >[1]);
            } else {
                setList(listKey, { table: patch });
            }
        },
        [listKey, setList, tableKey],
    );

    const advancedSettings = useMemo(() => {
        const albumGroupOptions =
            hasAlbumGroupColumn && tableKey === 'main'
                ? [
                      {
                          component: (
                              <Group justify="flex-end" w="100%">
                                  <Button
                                      onClick={() => setAlbumGroupOpen((prev) => !prev)}
                                      size="compact-md"
                                      variant={albumGroupOpen ? 'subtle' : 'filled'}
                                  >
                                      {t(albumGroupOpen ? 'common.close' : 'common.edit')}
                                  </Button>
                              </Group>
                          ),
                          id: 'albumGroupConfig',
                          label: t('table.config.general.albumGroupConfig'),
                      },
                      ...(albumGroupOpen
                          ? [
                                {
                                    component: (
                                        <Group justify="flex-end" w="100%">
                                            <NumberInput
                                                max={2000}
                                                min={0}
                                                onChange={(value) => {
                                                    const size = Math.max(
                                                        0,
                                                        Math.min(
                                                            2000,
                                                            typeof value === 'number' ? value : 0,
                                                        ),
                                                    );
                                                    setSettings({
                                                        general: { albumGroupImageSize: size },
                                                    });
                                                }}
                                                rightSection={
                                                    <Text isMuted isNoSelect pr="lg" size="sm">
                                                        px
                                                    </Text>
                                                }
                                                value={albumGroupImageSize}
                                                width={90}
                                            />
                                        </Group>
                                    ),
                                    id: 'albumImageSize',
                                    label: (
                                        <Text fw={500} pl="md" size="sm">
                                            {t('table.config.general.albumImageSize')}
                                        </Text>
                                    ),
                                },
                                {
                                    component: (
                                        <ListConfigBooleanControl
                                            onChange={(value) =>
                                                setSettings({
                                                    general: {
                                                        albumGroupShowFavoriteRating: value,
                                                    },
                                                })
                                            }
                                            value={albumGroupShowFavoriteRating}
                                        />
                                    ),
                                    id: 'albumGroupShowFavoriteRating',
                                    label: (
                                        <Text fw={500} pl="md" size="sm">
                                            {t('table.config.general.albumGroupShowFavoriteRating')}
                                        </Text>
                                    ),
                                },
                                {
                                    component: (
                                        <ListConfigBooleanControl
                                            onChange={(value) =>
                                                setSettings({
                                                    general: {
                                                        albumGroupVerticalLayout: value,
                                                    },
                                                })
                                            }
                                            value={albumGroupVerticalLayout}
                                        />
                                    ),
                                    id: 'albumGroupVerticalLayout',
                                    label: (
                                        <Text fw={500} pl="md" size="sm">
                                            {t('table.config.general.albumGroupVerticalLayout')}
                                        </Text>
                                    ),
                                },
                            ]
                          : []),
                  ]
                : [];

        const allOptions = [
            ...paginationOptions(t, list, (patch) => setList(listKey, patch)),
            {
                component: (
                    <ListSizeControl
                        onChange={(size) => setTableUpdate({ size })}
                        value={table.size}
                    />
                ),
                id: 'size',
                label: t('table.config.general.size'),
            },
            ...(
                [
                    ['enableHeader', 'showHeader'],
                    ['enableRowHoverHighlight', 'rowHoverHighlight'],
                    ['enableAlternateRowColors', 'alternateRowColors'],
                    ['enableHorizontalBorders', 'horizontalBorders'],
                    ['enableVerticalBorders', 'verticalBorders'],
                    ['autoFitColumns', 'autoFitColumns'],
                ] as const
            ).map(([id, key]) => ({
                component: (
                    <ListConfigBooleanControl
                        onChange={(value) => setTableUpdate({ [id]: value })}
                        value={
                            id === 'autoFitColumns'
                                ? tableKey === 'main' && list.table.autoFitColumns
                                : table[id]
                        }
                    />
                ),
                id,
                label: t(`table.config.general.${key}`),
            })),
            ...albumGroupOptions,
            ...(extraOptions || []),
        ];

        return allOptions.filter((option) => !optionsConfig?.[option.id]?.hidden);
    }, [
        t,
        list,
        table,
        tableKey,
        extraOptions,
        setList,
        listKey,
        setTableUpdate,
        optionsConfig,
        hasAlbumGroupColumn,
        albumGroupOpen,
        albumGroupImageSize,
        albumGroupShowFavoriteRating,
        albumGroupVerticalLayout,
        setSettings,
    ]);

    const essentialIds = new Set(['itemsPerPage', 'pagination', 'size']);
    const essentialSettings = advancedSettings.filter((o) => essentialIds.has(o.id));
    const secondarySettings = advancedSettings.filter((o) => !essentialIds.has(o.id));

    return (
        <>
            {section === 'general' && (
                <>
                    {essentialSettings.map((opt) => (
                        <SettingRow control={opt.component} key={opt.id} title={opt.label} />
                    ))}
                    {secondarySettings.length > 0 && (
                        <CollapsibleAdvanced label={t('table.config.advancedAppearance')}>
                            {secondarySettings.map((opt) => (
                                <SettingRow
                                    control={opt.component}
                                    key={opt.id}
                                    title={opt.label}
                                />
                            ))}
                            {hasAlbumGroupColumn && tableKey === 'main' && albumGroupOpen && (
                                <div style={{ padding: '8px 4px' }}>
                                    <AlbumGroupMetadataConfig />
                                </div>
                            )}
                        </CollapsibleAdvanced>
                    )}
                </>
            )}
            {section === 'columns' && (
                <ListFieldConfig
                    data={tableColumnsData}
                    enablePinColumnButtons={enablePinColumnButtons}
                    mode="table"
                    onChange={(columns) => setTableUpdate({ columns })}
                    value={table.columns}
                />
            )}
        </>
    );
};

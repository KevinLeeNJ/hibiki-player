import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { QuickSettingsShell } from '/@/renderer/features/settings/components/primitives/quick-settings-shell';
import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { GridConfig } from '/@/renderer/features/shared/components/grid-config';
import {
    DISPLAY_TYPES,
    ListConfigMenuFormProps,
} from '/@/renderer/features/shared/components/list-config-menu';
import { TableConfig } from '/@/renderer/features/shared/components/table-config';
import { useSettingsStore, useSettingsStoreActions } from '/@/renderer/store';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { ListDisplayType } from '/@/shared/types/types';

export const ListConfigSettingsForm = (props: ListConfigMenuFormProps) => {
    const { t } = useTranslation();
    const displayType = useSettingsStore(
        (state) => state.lists[props.listKey]?.display,
    ) as ListDisplayType;
    const { setList } = useSettingsStoreActions();

    const availableDisplayTypes = useMemo(() => {
        const localized = DISPLAY_TYPES.map((type) => ({
            label: (
                <Group align="center" gap="sm" justify="center" wrap="nowrap">
                    <Icon icon={type.icon} size="lg" />
                    {t(type.labelKey)}
                </Group>
            ),
            value: type.value,
        }));

        if (!props.displayTypes) {
            return localized;
        }

        return localized
            .map((type) => {
                const config = props.displayTypes?.find((c) => c.value === type.value);
                if (config?.hidden) {
                    return null;
                }
                const result: (typeof localized)[0] & { disabled?: boolean } = { ...type };
                if (config?.disabled) {
                    result.disabled = true;
                }
                return result;
            })
            .filter((type): type is NonNullable<typeof type> => type !== null);
    }, [props.displayTypes, t]);

    const displayTypeSelector =
        availableDisplayTypes.length > 1 ? (
            <SettingRow
                control={
                    <SegmentedControl
                        data={availableDisplayTypes}
                        fullWidth
                        onChange={(value) => {
                            setList(props.listKey, {
                                display: value as ListDisplayType,
                            });
                        }}
                        size="sm"
                        value={displayType}
                        withItemsBorders={false}
                    />
                }
                title={t('table.config.viewMode')}
            />
        ) : null;

    return (
        <Config displayType={displayType} displayTypeSelector={displayTypeSelector} {...props} />
    );
};

const Config = ({
    displayType,
    displayTypeSelector,
    optionsConfig,
    tableColumnsData,
    ...props
}: ListConfigMenuFormProps & {
    displayType: ListDisplayType;
    displayTypeSelector: React.ReactNode;
}) => {
    const { t } = useTranslation();
    let general: React.ReactNode = null;
    let columns: React.ReactNode = null;

    switch (displayType) {
        case ListDisplayType.DETAIL:
            if (props.detailConfig) {
                general = (
                    <TableConfig
                        enablePinColumnButtons={false}
                        listKey={props.listKey}
                        optionsConfig={props.detailConfig.optionsConfig}
                        section="general"
                        tableColumnsData={props.detailConfig.tableColumnsData}
                        tableKey="detail"
                    />
                );
                columns = (
                    <TableConfig
                        enablePinColumnButtons={false}
                        listKey={props.listKey}
                        optionsConfig={props.detailConfig.optionsConfig}
                        section="columns"
                        tableColumnsData={props.detailConfig.tableColumnsData}
                        tableKey="detail"
                    />
                );
            }
            break;

        case ListDisplayType.GRID:
            general = (
                <GridConfig
                    {...props}
                    gridRowsData={tableColumnsData}
                    optionsConfig={optionsConfig?.grid}
                    section="general"
                />
            );
            columns = (
                <GridConfig
                    {...props}
                    gridRowsData={tableColumnsData}
                    optionsConfig={optionsConfig?.grid}
                    section="columns"
                />
            );
            break;

        case ListDisplayType.TABLE:
            general = (
                <TableConfig
                    {...props}
                    optionsConfig={optionsConfig?.table}
                    section="general"
                    tableColumnsData={tableColumnsData}
                />
            );
            columns = (
                <TableConfig
                    {...props}
                    optionsConfig={optionsConfig?.table}
                    section="columns"
                    tableColumnsData={tableColumnsData}
                />
            );
            break;

        default:
            break;
    }

    return (
        <QuickSettingsShell title={t('table.config.title')}>
            {(displayTypeSelector || general) && (
                <SettingCard title={t('table.config.layoutTitle')}>
                    {displayTypeSelector}
                    {general}
                </SettingCard>
            )}
            {columns && (
                <SettingCard padded title={t('table.config.general.tableColumns')}>
                    {columns}
                </SettingCard>
            )}
        </QuickSettingsShell>
    );
};

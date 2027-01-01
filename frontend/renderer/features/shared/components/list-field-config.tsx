import type { ItemTableListColumnConfig } from '/@/renderer/store';

import { Collapse } from '@mantine/core';
import clsx from 'clsx';
import Fuse from 'fuse.js';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './table-config.module.css';
import { type Actions, type Field, useFieldActions, useFieldDrag } from './use-field-actions';

import { getTableColumnLabel } from '/@/renderer/features/shared/utils/table-column-label';
import {
    ActionIcon,
    ActionIconGroup,
    ActionIconProps,
} from '/@/shared/components/action-icon/action-icon';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useDebouncedState } from '/@/shared/hooks/use-debounced-state';
import { DragTarget } from '/@/shared/types/drag-and-drop';

interface FieldConfigProps<T extends Field> {
    data: { label: string; value: string }[];
    enablePinColumnButtons?: boolean;
    mode: 'grid' | 'table';
    onChange: (value: T[]) => void;
    value: T[];
}

interface FieldProps {
    actions: Actions;
    enablePin?: boolean;
    item: Field;
    label: string;
    matched: boolean;
}

export function ListFieldConfig<T extends Field>({
    data,
    enablePinColumnButtons,
    mode,
    onChange,
    value,
}: FieldConfigProps<T>) {
    const { t } = useTranslation();
    const actions = useFieldActions(value, onChange);
    const [search, setSearch] = useDebouncedState('', 300);
    const { labels, matches } = useFieldSearch(value, data, search);
    return (
        <Stack gap="xs">
            <Group justify="space-between" mb="md">
                <Text size="sm">
                    {t(mode === 'grid' ? 'common.gridRows' : 'common.tableColumns')}
                </Text>
                <TextInput
                    onChange={(e) => setSearch(e.currentTarget.value)}
                    placeholder={t('common.search')}
                    size="xs"
                />
            </Group>
            <div style={{ userSelect: 'none' }}>
                {value.map((item) => (
                    <FieldItem
                        actions={actions}
                        enablePin={enablePinColumnButtons}
                        item={item}
                        key={item.id}
                        label={labels[item.id]}
                        matched={matches.has(item.id)}
                    />
                ))}
            </div>
        </Stack>
    );
}

function useFieldSearch(value: Field[], data: FieldConfigProps<Field>['data'], search: string) {
    const { t } = useTranslation();
    const labels = useMemo(
        () =>
            Object.fromEntries(
                data.map(({ label, value }) => [value, getTableColumnLabel(value, label, t)]),
            ),
        [data, t],
    );
    const matches = useMemo(() => {
        if (!search.trim()) return new Set<string>();
        const fuse = new Fuse(value, {
            getFn: (item) => labels[item.id] || '',
            keys: ['id', 'label'],
            threshold: 0.3,
        });
        return new Set(fuse.search(search).map((result) => result.item.id));
    }, [value, labels, search]);
    return { labels, matches };
}

const FieldItem = memo(function FieldItem({
    actions,
    enablePin,
    item,
    label,
    matched,
}: FieldProps) {
    const { id } = item;
    const column = 'width' in item ? item : undefined;
    const { dragging, edge, handle, ref } = useFieldDrag(
        id,
        column ? DragTarget.TABLE_COLUMN : DragTarget.GRID_ROW,
        actions,
    );
    const primary = <FieldLabel actions={actions} handle={handle} item={item} label={label} />;
    const controls = <FieldActions actions={actions} enablePin={enablePin} item={item} />;
    return (
        <div
            className={clsx(styles.item, {
                [styles.draggedOverBottom]: edge === 'bottom',
                [styles.draggedOverTop]: edge === 'top',
                [styles.dragging]: dragging,
                [styles.matched]: matched,
            })}
            ref={ref}
        >
            {column ? (
                <ColumnDetails actions={actions} column={column} primary={primary}>
                    {controls}
                </ColumnDetails>
            ) : (
                <>
                    {primary}
                    <Group wrap="nowrap">{controls}</Group>
                </>
            )}
        </div>
    );
});

function ColumnDetails({
    actions,
    children,
    column,
    primary,
}: {
    actions: Actions;
    children: React.ReactNode;
    column: ItemTableListColumnConfig;
    primary: React.ReactNode;
}) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <>
            <div className={styles.itemPrimary}>
                {primary}
                <Group gap="xs" wrap="nowrap">
                    <Text isMuted size="xs">
                        {column.width}px
                    </Text>
                    <ActionIcon
                        aria-expanded={open}
                        aria-label={t('setting.columnDetails')}
                        icon={open ? 'arrowUpS' : 'arrowDownS'}
                        iconProps={{ size: 'sm' }}
                        onClick={() => setOpen((prev) => !prev)}
                        size="xs"
                        tooltip={{ label: t('setting.columnDetails') }}
                        variant="subtle"
                    />
                </Group>
            </div>
            <Collapse expanded={open}>
                <div className={styles.itemDetails}>
                    {children}
                    <ColumnWidth actions={actions} column={column} />
                </div>
            </Collapse>
        </>
    );
}

function ColumnWidth({ actions, column }: { actions: Actions; column: ItemTableListColumnConfig }) {
    const { id } = column;
    const { t } = useTranslation();
    return (
        <NumberInput
            className={clsx(styles.group, styles.numberInput)}
            hideControls={false}
            leftSection={
                <Tooltip label={t('table.config.general.autosize')}>
                    <Checkbox
                        checked={column.autoSize}
                        id={`${id}-autosize`}
                        onChange={(e) => actions.patch(id, { autoSize: e.currentTarget.checked })}
                        size="xs"
                    />
                </Tooltip>
            }
            max={2000}
            min={0}
            onChange={(value) =>
                actions.patch(id, {
                    width: typeof value === 'number' ? Math.min(2000, Math.max(0, value)) : 0,
                })
            }
            size="xs"
            step={10}
            stepHoldDelay={300}
            stepHoldInterval={100}
            value={column.width}
            variant="subtle"
        />
    );
}

const moves = [
    ['arrowUp', 'moveUp', -1],
    ['arrowDown', 'moveDown', 1],
] as const;
const pins = [
    ['arrowLeftToLine', 'pinToLeft', 'left'],
    ['arrowRightToLine', 'pinToRight', 'right'],
] as const;
const alignments = [
    ['alignLeft', 'start'],
    ['alignCenter', 'center'],
    ['alignRight', 'end'],
] as const;
const action = (
    icon: ActionIconProps['icon'],
    label: string,
    onClick: () => void,
    active = false,
) => (
    <ActionIcon
        aria-label={label}
        icon={icon}
        iconProps={{ size: 'md' }}
        key={icon}
        onClick={onClick}
        size="xs"
        tooltip={{ label }}
        variant={active ? 'filled' : 'subtle'}
    />
);

function FieldActions({
    actions,
    enablePin,
    item,
}: Pick<FieldProps, 'actions' | 'enablePin' | 'item'>) {
    const { t } = useTranslation();
    const { id } = item;
    const pin = (side: 'left' | 'right') =>
        actions.patch(id, { pinned: 'pinned' in item && item.pinned === side ? null : side });
    return (
        <>
            <ActionIconGroup className={styles.group}>
                {moves.map(([icon, key, delta]) =>
                    action(icon, t(`table.config.general.${key}`), () => actions.move(id, delta)),
                )}
            </ActionIconGroup>
            {enablePin && 'pinned' in item && (
                <ActionIconGroup className={styles.group}>
                    {pins.map(([icon, key, side]) =>
                        action(
                            icon,
                            t(`table.config.general.${key}`),
                            () => pin(side),
                            item.pinned === side,
                        ),
                    )}
                </ActionIconGroup>
            )}
            <ActionIconGroup className={styles.group}>
                {alignments.map(([icon, align]) =>
                    action(
                        icon,
                        t(`table.config.general.${icon}`),
                        () => actions.patch(id, { align }),
                        item.align === align,
                    ),
                )}
            </ActionIconGroup>
        </>
    );
}

function FieldLabel({
    actions,
    handle,
    item,
    label,
}: Pick<FieldProps, 'actions' | 'item' | 'label'> & {
    handle: React.RefObject<HTMLButtonElement | null>;
}) {
    const { id } = item;
    return (
        <Group wrap="nowrap">
            <ActionIcon
                icon="dragVertical"
                iconProps={{ size: 'md' }}
                ref={handle}
                size="xs"
                style={{ cursor: 'grab' }}
                variant="default"
            />
            <Checkbox
                checked={item.isEnabled}
                id={id}
                label={label}
                onChange={(e) => actions.patch(id, { isEnabled: e.currentTarget.checked })}
                size="sm"
            />
        </Group>
    );
}

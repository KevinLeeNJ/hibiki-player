import {
    Checkbox,
    CloseButton,
    Combobox,
    ComboboxItem,
    ComboboxItemGroup,
    Group,
    InputBase,
    MultiSelectProps as MantineMultiSelectProps,
    ScrollArea,
    Text,
    useCombobox,
} from '@mantine/core';
import clsx from 'clsx';
import { CSSProperties, MouseEvent, useMemo, useState } from 'react';

import { fieldClasses, inputStyles } from '../text-input/input-styles';
import styles from './multi-select.module.css';

export interface MultiSelectProps extends MantineMultiSelectProps {
    maxWidth?: CSSProperties['maxWidth'];
    width?: CSSProperties['width'];
}

interface NormalizedGroup {
    group?: string;
    items: ComboboxItem[];
}

function normalizeMultiSelectData(data: MultiSelectProps['data']): NormalizedGroup[] {
    if (!data || data.length === 0) {
        return [];
    }
    const ungrouped: ComboboxItem[] = [];
    const groups: NormalizedGroup[] = [];

    for (const entry of data) {
        if (typeof entry === 'string') {
            ungrouped.push({ label: entry, value: entry });
        } else if ('items' in entry) {
            const groupEntry = entry as ComboboxItemGroup<ComboboxItem | string>;
            groups.push({
                group:
                    typeof groupEntry.group === 'string'
                        ? groupEntry.group
                        : groupEntry.group != null
                          ? String(groupEntry.group)
                          : undefined,
                items: groupEntry.items.map((item) =>
                    typeof item === 'string' ? { label: item, value: item } : item,
                ),
            });
        } else {
            ungrouped.push(entry as ComboboxItem);
        }
    }

    if (ungrouped.length > 0) {
        return [{ items: ungrouped }, ...groups];
    }
    return groups;
}

export const MultiSelect = ({
    'aria-label': ariaLabel,
    clearable = false,
    data,
    defaultValue,
    description,
    disabled = false,
    label,
    maxDropdownHeight = 260,
    maxWidth,
    nothingFoundMessage,
    onChange,
    placeholder,
    searchable = false,
    size,
    value,
    variant = 'default',
    width,
}: MultiSelectProps) => {
    const [search, setSearch] = useState('');
    const [uncontrolledValue, setUncontrolledValue] = useState<string[]>(defaultValue ?? []);
    const selectedValues = value ?? uncontrolledValue;
    const selectedSet = useMemo(() => new Set(selectedValues), [selectedValues]);

    const combobox = useCombobox({
        onDropdownClose: () => {
            combobox.resetSelectedOption();
            setSearch('');
        },
        onDropdownOpen: () => {
            combobox.updateSelectedOptionIndex('active');
        },
    });

    const groups = useMemo(() => normalizeMultiSelectData(data), [data]);

    const labelMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const group of groups) {
            for (const item of group.items) {
                map.set(item.value, item.label);
            }
        }
        return map;
    }, [groups]);

    const filteredGroups = useMemo(() => {
        const needle = search.trim().toLowerCase();
        if (!needle) return groups;
        return groups
            .map((group) => ({
                ...group,
                items: group.items.filter(
                    (item) =>
                        item.label.toLowerCase().includes(needle) ||
                        item.value.toLowerCase().includes(needle),
                ),
            }))
            .filter((group) => group.items.length > 0);
    }, [groups, search]);

    const commitValues = (next: string[]) => {
        if (value === undefined) {
            setUncontrolledValue(next);
        }
        onChange?.(next);
    };

    const handleToggle = (itemValue: string) => {
        const next = selectedSet.has(itemValue)
            ? selectedValues.filter((v) => v !== itemValue)
            : [...selectedValues, itemValue];
        commitValues(next);
    };

    const handleClear = (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        commitValues([]);
    };

    const selectedLabels = selectedValues.map((v) => labelMap.get(v) ?? v);
    const summaryText = selectedLabels.join(', ');
    const style: CSSProperties | undefined = maxWidth || width ? { maxWidth, width } : undefined;
    const showClear = clearable && !disabled && selectedValues.length > 0;

    return (
        <Combobox
            classNames={{ dropdown: inputStyles.dropdown, option: styles.option }}
            disabled={disabled}
            onOptionSubmit={handleToggle}
            store={combobox}
            withinPortal
        >
            <Combobox.Target>
                <InputBase
                    aria-label={ariaLabel}
                    classNames={{
                        ...fieldClasses,
                        input: clsx(inputStyles.input, styles.trigger, {
                            [styles.clearable]: showClear,
                        }),

                        root: clsx('mantine-MultiSelect-root', inputStyles.selectRoot, styles.root),
                    }}
                    component="button"
                    description={description}
                    disabled={disabled}
                    label={label}
                    onClick={() => combobox.toggleDropdown()}
                    pointer
                    rightSection={
                        <Group gap={2} wrap="nowrap">
                            {showClear && (
                                <CloseButton
                                    aria-label="Clear selection"
                                    classNames={{ root: inputStyles.clearButton }}
                                    onClick={handleClear}
                                    onMouseDown={(e) => e.preventDefault()}
                                    size="sm"
                                />
                            )}
                            <Combobox.Chevron />
                        </Group>
                    }
                    rightSectionPointerEvents={showClear ? 'all' : 'none'}
                    rightSectionWidth={showClear ? 52 : 30}
                    size={size}
                    style={style}
                    title={summaryText || undefined}
                    type="button"
                    variant={variant}
                >
                    {selectedValues.length > 0 ? (
                        <Group className={styles.summaryRow} gap={6} wrap="nowrap">
                            <span className={styles.summaryText}>{summaryText}</span>
                            {selectedValues.length > 1 && (
                                <span className={styles.countBadge}>{selectedValues.length}</span>
                            )}
                        </Group>
                    ) : (
                        <span className={styles.placeholder}>{placeholder ?? ''}</span>
                    )}
                </InputBase>
            </Combobox.Target>

            <Combobox.Dropdown>
                {searchable && (
                    <Combobox.Search
                        onChange={(event) => setSearch(event.currentTarget.value)}
                        placeholder={placeholder ?? 'Search...'}
                        value={search}
                    />
                )}
                <Combobox.Options>
                    <ScrollArea.Autosize mah={maxDropdownHeight} type="scroll">
                        {filteredGroups.length === 0 ? (
                            <Combobox.Empty>{nothingFoundMessage ?? 'No options'}</Combobox.Empty>
                        ) : (
                            filteredGroups.map((group) => {
                                const rendered = group.items.map((item) => {
                                    const checked = selectedSet.has(item.value);
                                    return (
                                        <Combobox.Option
                                            active={checked}
                                            aria-selected={checked}
                                            data-checked={checked || undefined}
                                            disabled={item.disabled}
                                            key={item.value}
                                            value={item.value}
                                        >
                                            <Group gap="xs" wrap="nowrap">
                                                <Checkbox
                                                    aria-hidden
                                                    checked={checked}
                                                    disabled={item.disabled}
                                                    onChange={() => {}}
                                                    readOnly
                                                    size="xs"
                                                    tabIndex={-1}
                                                />
                                                <Text className={styles.optionLabel} size="sm">
                                                    {item.label}
                                                </Text>
                                            </Group>
                                        </Combobox.Option>
                                    );
                                });
                                return group.group ? (
                                    <Combobox.Group key={group.group} label={group.group}>
                                        {rendered}
                                    </Combobox.Group>
                                ) : (
                                    rendered
                                );
                            })
                        )}
                    </ScrollArea.Autosize>
                </Combobox.Options>
            </Combobox.Dropdown>
        </Combobox>
    );
};

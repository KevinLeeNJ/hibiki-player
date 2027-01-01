import { nanoid } from 'nanoid/non-secure';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { settingOptions } from '../setting-option';

import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import {
    PlayerFilter,
    PlayerFilterField,
    PlayerFilterOperator,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import {
    NDSongQueryBooleanOperators,
    NDSongQueryNumberOperators,
    NDSongQueryStringOperators,
} from '/@/shared/api/navidrome/navidrome-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';

type Kind = 'boolean' | 'number' | 'string';

const fields = [
    ['name', 'string'],
    ['albumArtist', 'string'],
    ['artist', 'string'],
    ['duration', 'number'],
    ['genre', 'string'],
    ['year', 'number'],
    ['releaseYear', 'number'],
    ['note', 'string'],
    ['path', 'string'],
    ['playCount', 'number'],
    ['favorite', 'boolean'],
    ['rating', 'number'],
] as const satisfies readonly (readonly [PlayerFilterField, Kind])[];

const operators = {
    boolean: NDSongQueryBooleanOperators,
    number: NDSongQueryNumberOperators.filter(({ value }) => value !== 'inTheRange'),
    string: [...NDSongQueryStringOperators, { value: 'regex' }],
};

const labels: Record<string, string> = {
    gt: 'filterOperator.isGreaterThan',
    isMissing: 'isMissing',
    isPresent: 'isPresent',
    lt: 'filterOperator.isLessThan',
    regex: 'filterOperator.matchesRegex',
};

interface FilterProps {
    filter: PlayerFilter;
    remove: () => void;
    update: (patch: Partial<PlayerFilter>) => void;
}

function FilterValue({ filter, kind, update }: Omit<FilterProps, 'remove'> & { kind: Kind }) {
    const { value } = filter;
    const disabled = !filter.isEnabled;
    if (kind === 'boolean') {
        return (
            <Select
                data={[
                    { label: 'true', value: 'true' },
                    { label: 'false', value: 'false' },
                ]}
                disabled={disabled}
                onChange={(next) => update({ value: next === 'true' })}
                size="sm"
                style={{ flex: 1 }}
                value={value?.toString() || 'false'}
            />
        );
    }
    if (kind === 'number') {
        return (
            <NumberInput
                disabled={disabled}
                onChange={(next) => update({ value: Number(next) || 0 })}
                size="sm"
                value={value != null ? Number(value) : undefined}
                width="30%"
            />
        );
    }
    return (
        <TextInput
            disabled={disabled}
            onChange={(e) => update({ value: e.currentTarget.value })}
            size="sm"
            value={(value as string) || ''}
            width="30%"
        />
    );
}

const fieldKind = (field: PlayerFilterField) =>
    fields.find(([key]) => key === field)?.[1] ?? 'string';

function FilterRow({ filter, remove, update }: FilterProps) {
    const { t } = useTranslation();
    const kind = fieldKind(filter.field);
    const changeField = (field: PlayerFilterField) => {
        const type = fieldKind(field);
        update({
            field,
            operator: operators[type][0].value as PlayerFilterOperator,
            value: type === 'boolean' ? false : type === 'number' ? 0 : '',
        });
    };
    const props = { disabled: !filter.isEnabled, size: 'sm', style: { flex: 1 } } as const;
    const fieldOptions = fields.map(([value]) => ({
        label: t('table.config.label.' + (value === 'name' ? 'title' : value)),
        value,
    }));
    const operatorOptions = operators[kind].map(({ value }) => ({
        label: t(labels[value] ?? 'filterOperator.' + value),
        value,
    }));
    return (
        <Group gap="sm" wrap="nowrap">
            <Checkbox
                checked={filter.isEnabled ?? true}
                onChange={(event) => update({ isEnabled: event.currentTarget.checked })}
            />
            <Select
                {...props}
                data={fieldOptions}
                onChange={(field) => changeField(field as PlayerFilterField)}
                value={filter.field}
            />
            <Select
                {...props}
                data={operatorOptions}
                onChange={(operator) => update({ operator: operator as PlayerFilterOperator })}
                value={filter.operator}
            />
            <FilterValue filter={filter} kind={kind} update={update} />
            <ActionIcon icon="remove" onClick={remove} size="sm" variant="subtle" />
        </Group>
    );
}

export const PlayerFilterSettings = memo(() => {
    const { t } = useTranslation();
    const filters = useSettingsStore((state) => state.playback.filters);
    const { setPlaybackFilters } = useSettingsStoreActions();
    const add = () =>
        setPlaybackFilters([
            ...filters,
            { field: 'name', id: nanoid(), isEnabled: true, operator: 'is', value: '' },
        ]);
    const option = settingOptions(t);
    const extra =
        filters.length > 0 ? (
            <Stack gap="sm">
                {filters.map((filter) => (
                    <FilterRow
                        filter={filter}
                        key={filter.id}
                        remove={() => setPlaybackFilters(filters.filter((f) => f.id !== filter.id))}
                        update={(patch) =>
                            setPlaybackFilters(
                                filters.map((f) => (f.id === filter.id ? { ...f, ...patch } : f)),
                            )
                        }
                    />
                ))}
            </Stack>
        ) : undefined;
    return (
        <SettingsSection
            extra={extra}
            options={[
                option(
                    'setting.playerFilters',
                    <Button onClick={add} size="compact-md" variant="default">
                        {t('common.add')}
                    </Button>,
                ),
            ]}
            title={t('page.setting.playerFilters')}
        />
    );
});

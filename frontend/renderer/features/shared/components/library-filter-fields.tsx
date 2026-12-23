import { useTranslation } from 'react-i18next';

import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { YesNoSelect } from '/@/shared/components/yes-no-select/yes-no-select';
import { useDebouncedCallback } from '/@/shared/hooks/use-debounced-callback';

interface BooleanProps {
    disabled?: boolean;
    label: string;
    onChange: (value: boolean | null) => void;
    value?: boolean;
}

interface RangeProps extends YearProps {
    disabled?: boolean;
    server: 'jellyfin' | 'subsonic';
}

interface YearProps {
    query: { maxYear?: number; minYear?: number };
    setMaxYear: (year: null | number) => void;
    setMinYear: (year: null | number) => void;
}

export function BooleanSegmentFilter({ label, onChange, value }: BooleanProps) {
    const { t } = useTranslation();
    return (
        <Stack gap="xs">
            <Text size="sm" weight={500}>
                {label}
            </Text>
            <SegmentedControl
                data={[
                    { label: t('common.none'), value: 'none' },
                    { label: t('common.yes'), value: 'true' },
                    { label: t('common.no'), value: 'false' },
                ]}
                onChange={(next) => onChange(next === 'none' ? null : next === 'true')}
                size="sm"
                value={value?.toString() ?? 'none'}
                w="100%"
            />
        </Stack>
    );
}

export function ExactYearFilter({ query, setMaxYear, setMinYear }: YearProps) {
    const { t } = useTranslation();
    const onChange = useDebouncedCallback((next: number | string) => {
        const year = Number(next);
        const value = Number.isFinite(year) && year > 0 ? year : null;
        setMinYear(value);
        setMaxYear(value);
    }, 300);
    return (
        <NumberInput
            hideControls={false}
            label={t('common.year')}
            max={5000}
            min={0}
            onChange={onChange}
            value={query.minYear}
        />
    );
}

export function ToggleFilter({ disabled, label, onChange, value }: BooleanProps) {
    return (
        <Group justify="space-between">
            <Text>{label}</Text>
            <Switch
                checked={value ?? false}
                disabled={disabled}
                onChange={(event) => {
                    if (!disabled || !event.target.checked) onChange(event.target.checked || null);
                }}
            />
        </Group>
    );
}

export function YearRangeFilter({ disabled, query, server, setMaxYear, setMinYear }: RangeProps) {
    const { t } = useTranslation();
    const jellyfin = server === 'jellyfin';
    const bounds = jellyfin
        ? { max: 2300, min: 1700, required: !!query.minYear }
        : { max: 5000, min: 0 };
    const update = (setYear: YearProps['setMinYear']) => (next: number | string) => {
        const year = Number(next);
        if (disabled && next !== '' && !Number.isNaN(year)) return;
        const valid = jellyfin ? year >= 1700 && year <= 2300 : Number.isFinite(year) && year > 0;
        setYear(valid ? year : null);
    };
    const onMinChange = useDebouncedCallback(update(setMinYear), 300);
    const onMaxChange = useDebouncedCallback(update(setMaxYear), 300);
    return (
        <Group grow>
            <NumberInput
                {...bounds}
                disabled={disabled}
                hideControls={false}
                label={t('filter.fromYear')}
                onChange={onMinChange}
                value={query.minYear}
            />
            <NumberInput
                {...bounds}
                disabled={disabled}
                hideControls={false}
                label={t('filter.toYear')}
                onChange={onMaxChange}
                value={query.maxYear}
            />
        </Group>
    );
}

export function YesNoFilter({ label, onChange, value }: BooleanProps) {
    return (
        <YesNoSelect
            label={label}
            onChange={(next) => onChange(next ? next === 'true' : null)}
            value={value ? 'true' : undefined}
        />
    );
}

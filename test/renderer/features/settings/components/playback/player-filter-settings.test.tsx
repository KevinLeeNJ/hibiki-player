// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PlayerFilterSettings } from '/@/renderer/features/settings/components/playback/player-filter-settings';

const update = vi.hoisted(() => vi.fn());
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/store', () => ({
    useSettingsStore: () => [
        { field: 'name', id: 'x', isEnabled: true, operator: 'regex', value: 'track' },
    ],
    useSettingsStoreActions: () => ({ setPlaybackFilters: update }),
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ extra }: { extra: ReactNode }) => extra,
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({ ActionIcon: () => null }));
vi.mock('/@/shared/components/button/button', () => ({ Button: () => null }));
vi.mock('/@/shared/components/checkbox/checkbox', () => ({ Checkbox: () => null }));
vi.mock('/@/shared/components/group/group', () => ({ Group: 'div' }));
vi.mock('/@/shared/components/stack/stack', () => ({ Stack: 'div' }));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/select/select', () => ({
    Select: ({
        data,
        onChange,
    }: {
        data: { label: string; value: string }[];
        onChange: (value: string) => void;
    }) => (
        <select onChange={(event) => onChange(event.target.value)}>
            {data.map(({ label, value }) => (
                <option key={value} value={value}>
                    {label}
                </option>
            ))}
        </select>
    ),
}));

afterEach(cleanup);

it('resets the operator and typed value when changing a player filter field', () => {
    render(<PlayerFilterSettings />);
    const [fields] = screen.getAllByRole('combobox');
    expect(screen.getByText('filterOperator.matchesRegex')).toBeTruthy();
    for (const [field, value] of [
        ['favorite', false],
        ['year', 0],
        ['artist', ''],
    ] as const) {
        fireEvent.change(fields, { target: { value: field } });
        expect(update).toHaveBeenLastCalledWith([
            { field, id: 'x', isEnabled: true, operator: 'is', value },
        ]);
    }
});

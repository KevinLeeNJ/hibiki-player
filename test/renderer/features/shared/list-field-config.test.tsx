// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ListFieldConfig } from '/@/renderer/features/shared/components/list-field-config';
import { TableColumn } from '/@/shared/types/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

const fields = [TableColumn.TITLE, TableColumn.YEAR].map((id) => ({
    align: 'start' as const,
    id,
    isEnabled: true,
}));
const data = fields.map(({ id }) => ({ label: id, value: id }));

describe('list field controls', () => {
    it('edits the reordered grid row and preserves the adjacent row', () => {
        const change = vi.fn();
        function Grid() {
            const [rows, setRows] = useState(fields);
            return (
                <ListFieldConfig
                    data={data}
                    mode="grid"
                    onChange={(next) => {
                        setRows(next);
                        change(next);
                    }}
                    value={rows}
                />
            );
        }
        render(
            <MantineProvider>
                <Grid />
            </MantineProvider>,
        );
        fireEvent.click(screen.getAllByLabelText('table.config.general.moveDown')[0]);
        expect(change).toHaveBeenLastCalledWith([fields[1], fields[0]]);
        fireEvent.click(screen.getAllByLabelText('table.config.general.alignRight')[0]);
        expect(change).toHaveBeenLastCalledWith([{ ...fields[1], align: 'end' }, fields[0]]);
        expect(screen.queryByLabelText('setting.columnDetails')).toBeNull();
    });

    it('keeps width and autosize when unpinning a table column', () => {
        const change = vi.fn();
        const column = { ...fields[0], autoSize: true, pinned: 'left' as const, width: 100 };
        render(
            <MantineProvider>
                <ListFieldConfig
                    data={data}
                    enablePinColumnButtons
                    mode="table"
                    onChange={change}
                    value={[column]}
                />
            </MantineProvider>,
        );
        fireEvent.click(screen.getByLabelText('setting.columnDetails'));
        fireEvent.click(screen.getByLabelText('table.config.general.pinToLeft'));
        expect(change).toHaveBeenCalledWith([{ ...column, pinned: null }]);
    });
});

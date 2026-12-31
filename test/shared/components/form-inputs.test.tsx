// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DateInput } from '/@/shared/components/date-picker/date-picker';
import { DateTimePicker } from '/@/shared/components/date-time-picker/date-time-picker';
import { FileInput } from '/@/shared/components/file-input/file-input';
import { JsonInput } from '/@/shared/components/json-input/json-input';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { Select } from '/@/shared/components/select/select';
import { inputStyles } from '/@/shared/components/text-input/input-styles';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Textarea } from '/@/shared/components/textarea/textarea';

describe('Shared inputs', () => {
    beforeEach(() => {
        vi.stubGlobal('matchMedia', () => ({
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        }));
        vi.stubGlobal(
            'ResizeObserver',
            class {
                disconnect = vi.fn();
                observe = vi.fn();
                unobserve = vi.fn();
            },
        );
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('preserves Mantine inputs, disabled state and caller overrides', () => {
        render(
            <MantineProvider>
                <TextInput classNames={{ input: 'custom-input' }} label="Name" />
                <NumberInput disabled label="数量" />
                <FileInput disabled label="File" />
                <PasswordInput disabled label="Password" />
                <JsonInput disabled label="JSON" />
                <Textarea disabled label="Description" />
                <Select data={['A']} disabled label="Select" />
            </MantineProvider>,
        );
        expect(screen.getByLabelText('Name').classList.contains('custom-input')).toBe(true);
        for (const name of ['数量', 'File', 'Password', 'JSON', 'Description', 'Select']) {
            expect(
                screen
                    .getByLabelText(name, { selector: 'input,button,textarea' })
                    .matches(':disabled'),
            ).toBe(true);
        }
    });

    it('lets callers override dimensions, size, classes and spell checking', () => {
        render(
            <MantineProvider>
                <TextInput
                    classNames={{ root: 'custom-root' }}
                    label="Search"
                    maxWidth={200}
                    size="lg"
                    spellCheck
                    style={{ width: '50%' }}
                    width={100}
                />
                <Textarea label="Notes" />
            </MantineProvider>,
        );
        const field = screen.getByLabelText('Search');
        const root = field.closest<HTMLElement>('.custom-root');
        expect(root?.style.width).toBe('50%');
        expect(root?.style.maxWidth).toBe('200px');
        expect(field.closest<HTMLElement>('[data-size]')?.dataset.size).toBe('lg');
        expect(field.getAttribute('spellcheck')).toBe('true');
        expect(screen.getByLabelText('Notes').getAttribute('spellcheck')).toBe('false');
    });

    it.each([undefined, false])('respects date popover withinPortal=%s', async (withinPortal) => {
        const { container } = render(
            <MantineProvider>
                <DateTimePicker
                    label="Date and time"
                    popoverProps={withinPortal === undefined ? undefined : { withinPortal }}
                />
            </MantineProvider>,
        );
        fireEvent.click(screen.getByLabelText('Date and time'));
        const dialog = await screen.findByRole('dialog');
        expect(container.contains(dialog)).toBe(withinPortal === false);
    });

    it.each([DateInput, DateTimePicker])('clears a date and supports focus', (Picker) => {
        const onChange = vi.fn();
        render(
            <MantineProvider>
                <Picker
                    classNames={{ label: 'custom-label' }}
                    clearable
                    clearButtonProps={{ 'aria-label': 'Clear' }}
                    label="日期"
                    onChange={onChange}
                    value="2024-06-01"
                />
            </MantineProvider>,
        );
        expect(screen.getByText('日期').classList.contains('custom-label')).toBe(true);
        const field = screen.getByLabelText('日期');
        expect(field.classList.contains(inputStyles.clearable)).toBe(true);
        field.focus();
        expect(document.activeElement).toBe(field);
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
        expect(onChange).toHaveBeenCalledWith(null);
    });
});

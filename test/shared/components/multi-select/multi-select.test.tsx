// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MultiSelect } from '/@/shared/components/multi-select/multi-select';

Object.defineProperty(window, 'matchMedia', {
    value: (query: string) => ({
        addEventListener: () => {},
        addListener: () => {},
        dispatchEvent: () => false,
        matches: false,
        media: query,
        onchange: null,
        removeEventListener: () => {},
        removeListener: () => {},
    }),
    writable: true,
});

Object.defineProperty(globalThis, 'ResizeObserver', {
    value: class ResizeObserver {
        disconnect = vi.fn();
        observe = vi.fn();
        unobserve = vi.fn();
    },
    writable: true,
});

describe('MultiSelect (dropdown + checkbox)', () => {
    afterEach(cleanup);

    it('renders single-line summary with count badge and toggles checkboxes in dropdown', () => {
        const onChange = vi.fn();
        render(
            <MantineProvider>
                <MultiSelect
                    aria-label="Services"
                    clearable
                    data={[
                        { label: 'Last.fm', value: 'lastFM' },
                        { label: 'NetEase', value: 'netease' },
                        { label: 'QQ Music', value: 'qqMusic' },
                    ]}
                    onChange={onChange}
                    placeholder="Select services"
                    value={['lastFM', 'netease']}
                />
            </MantineProvider>,
        );

        expect(screen.getByText('Last.fm, NetEase')).toBeTruthy();
        expect(screen.getByText('2')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Services' }));
        fireEvent.click(screen.getByRole('option', { name: 'QQ Music' }));
        expect(onChange).toHaveBeenCalledWith(['lastFM', 'netease', 'qqMusic']);

        fireEvent.click(screen.getByRole('option', { name: 'Last.fm' }));
        expect(onChange).toHaveBeenCalledWith(['netease']);
    });

    it('clears all selected values when clear button is clicked', () => {
        const onChange = vi.fn();
        render(
            <MantineProvider>
                <MultiSelect
                    aria-label="Services"
                    clearable
                    data={[{ label: 'NetEase', value: 'netease' }]}
                    onChange={onChange}
                    value={['netease']}
                />
            </MantineProvider>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
        expect(onChange).toHaveBeenCalledWith([]);
    });
});

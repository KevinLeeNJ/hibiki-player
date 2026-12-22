// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { Switch } from '/@/shared/components/switch/switch';

const renderWithMantine = (ui: React.ReactElement) =>
    render(<MantineProvider>{ui}</MantineProvider>);

describe('Switch (Uiverse shaggy-ape-11)', () => {
    beforeEach(() => {
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                addEventListener: vi.fn(),
                addListener: vi.fn(),
                dispatchEvent: vi.fn(),
                matches: false,
                media: query,
                onchange: null,
                removeEventListener: vi.fn(),
                removeListener: vi.fn(),
            }),
            writable: true,
        });
    });

    afterEach(cleanup);

    it('renders a switch role, toggles checked state on click, and calls onChange', () => {
        const handleChange = vi.fn();
        renderWithMantine(<Switch aria-label="Toggle" onChange={handleChange} />);

        const input = screen.getByRole('switch', { name: 'Toggle' }) as HTMLInputElement;
        expect(input.checked).toBe(false);

        fireEvent.click(input);
        expect(input.checked).toBe(true);
        expect(handleChange).toHaveBeenCalledTimes(1);
    });

    it('respects disabled, label, description, and forwards ref to the input element', () => {
        const inputRef = createRef<HTMLInputElement>();
        renderWithMantine(
            <Switch
                description="Follow dominant cover color"
                disabled
                label="Dynamic accent"
                ref={inputRef}
            />,
        );

        const input = screen.getByRole('switch', { name: /Dynamic accent/i }) as HTMLInputElement;
        expect(input.disabled).toBe(true);
        expect(inputRef.current).toBe(input);
        expect(screen.getByText('Follow dominant cover color')).toBeTruthy();
    });

    it('retains Uiverse.io credit header in switch.tsx and switch.module.css', () => {
        const credit =
            'From Uiverse.io by arghyaBiswasDev - https://uiverse.io/arghyaBiswasDev/shaggy-ape-11';
        const license = 'MIT License, Copyright (c) arghyaBiswasDev (Arghya Biswas)';

        const tsx = readFileSync(
            resolve(process.cwd(), 'frontend/shared/components/switch/switch.tsx'),
            'utf8',
        );
        const css = readFileSync(
            resolve(process.cwd(), 'frontend/shared/components/switch/switch.module.css'),
            'utf8',
        );

        expect(tsx).toContain(credit);
        expect(tsx).toContain(license);
        expect(css).toContain(credit);
        expect(css).toContain(license);
    });

    it('uses 0.4s transitions, translate(1.4em, -50%), and cover-derived theme tokens', () => {
        const switchCss = readFileSync(
            resolve(process.cwd(), 'frontend/shared/components/switch/switch.module.css'),
            'utf8',
        );
        const globalCss = readFileSync(
            resolve(process.cwd(), 'frontend/renderer/styles/liquid-glass-global.css'),
            'utf8',
        );

        expect(switchCss).toContain('0.4s');
        expect(switchCss).toContain('translate(1.4em, -50%)');
        expect(switchCss).toContain('--theme-colors-primary-filled');
        expect(switchCss).toContain('--lg-theme-accent');

        expect(globalCss).toContain('--lg-theme-accent-dark');
        expect(globalCss).toContain('--lg-theme-accent-light');
        expect(globalCss).toContain('--lg-link-hover: var(--lg-theme-accent);');
    });
});

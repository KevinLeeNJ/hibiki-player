// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { EffectParameter } from '/@/renderer/features/settings/components/playback/effect-parameter';

function Knee() {
    const [value, setValue] = useState(2.83);
    return (
        <EffectParameter max={10} min={1} onChange={setValue} step={0.5} unit="dB" value={value} />
    );
}

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('keeps the hundredths of the compressor knee preset on keyboard steps', () => {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
    render(
        <MantineProvider>
            <Knee />
        </MantineProvider>,
    );
    const thumb = screen.getByRole('slider');
    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    expect(thumb.getAttribute('aria-valuenow')).toBe('3.33');
    fireEvent.keyDown(thumb, { key: 'ArrowLeft' });
    expect(thumb.getAttribute('aria-valuenow')).toBe('2.83');
});

// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CustomPlayerbarSlider } from '/@/renderer/features/player/components/playerbar-slider';

vi.mock('/@/renderer/features/player/components/native-playerbar-waveform', () => ({
    NativePlayerbarWaveform: () => null,
}));

vi.mock('/@/renderer/features/player/components/scrobble-status', () => ({
    ScrobbleStatus: () => null,
}));

vi.mock('/@/renderer/features/player/components/playerbar-seek-slider', () => ({
    PlayerbarSeekSlider: () => null,
}));

vi.mock('/@/renderer/store', () => ({
    useAppStore: () => false,
    useAppStoreActions: () => ({ setShowTimeRemaining: vi.fn() }),
    usePlayerSong: () => undefined,
    usePlayerTimestamp: () => 0,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    PlayerbarSliderType: { SLIDER: 'slider', WAVEFORM: 'waveform' },
    usePlayerbarSlider: () => ({ type: 'slider' }),
}));

vi.mock('/@/shared/components/slider/slider', () => ({
    Slider: ({
        classNames,
        'data-zero': dataZero,
    }: {
        classNames?: { root?: string };
        'data-zero'?: string;
    }) => (
        <div
            className={classNames?.root}
            data-testid="custom-playerbar-slider"
            data-zero={dataZero}
        />
    ),
}));

afterEach(cleanup);

describe('CustomPlayerbarSlider', () => {
    it('marks the slider as zero when value is 0 or at min and clears it above min', () => {
        const { rerender } = render(<CustomPlayerbarSlider max={100} min={0} value={0} />);

        const zeroEl = screen.getByTestId('custom-playerbar-slider');
        expect(zeroEl.getAttribute('data-zero')).toBe('true');
        expect(zeroEl.className).toContain('zero');

        rerender(<CustomPlayerbarSlider max={100} min={0} value={25} />);

        const activeEl = screen.getByTestId('custom-playerbar-slider');
        expect(activeEl.getAttribute('data-zero')).toBeNull();
        expect(activeEl.className).not.toContain('zero');
    });

    it('treats non-finite values as zero', () => {
        render(<CustomPlayerbarSlider max={100} min={0} value={Number.NaN} />);

        expect(screen.getByTestId('custom-playerbar-slider').getAttribute('data-zero')).toBe(
            'true',
        );
    });

    it('expands the liquid-glass slider track only on hover or keyboard :focus-visible', () => {
        const css = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/player/components/playerbar-slider.module.css',
            ),
            'utf8',
        );
        expect(css).toContain('.root:has(:focus-visible) :global(.mantine-Slider-track)');
        expect(css).not.toContain('.root:focus-within :global(.mantine-Slider-track)');
    });
});

import { describe, expect, it } from 'vitest';

import { expandedAlbumColors } from '/@/renderer/features/albums/components/expanded-album-colors';
import { getContrastRatio, parseColorToRgb } from '/@/renderer/themes/adaptive-accent';

describe('expanded album colors', () => {
    it('keeps text readable over the original cover and every track state', () => {
        const grays = Array.from({ length: 256 }, (_, i) => `rgb(${i}, ${i}, ${i})`);
        for (const cover of [...grays, '#ff0000', '#00ff00', '#0000ff', '#ec008c', '#008080']) {
            const palette = expandedAlbumColors(cover)!;
            expect(parseColorToRgb(palette['--album-surface'])).toEqual(parseColorToRgb(cover));
            const ink = parseColorToRgb(palette['--album-ink'])!;
            for (const key of [
                '--album-surface',
                '--album-hover',
                '--album-selected',
                '--album-selected-hover',
            ] as const) {
                const contrast = getContrastRatio(ink, parseColorToRgb(palette[key])!);
                expect(contrast, `${cover} ${key}`).toBeGreaterThanOrEqual(4.5);
            }
            expect(new Set(Object.values(palette)).size).toBe(5);
        }
    });

    it('uses theme defaults when loading, missing artwork or extraction fails', () => {
        expect(expandedAlbumColors(undefined)).toBeUndefined();
        expect(expandedAlbumColors('var(--theme-colors-foreground-muted)')).toBeUndefined();
        expect(expandedAlbumColors('rgba(0, 0, 0, 0)')).toBeUndefined();
    });
});

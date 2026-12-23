import { describe, expect, it } from 'vitest';

import { buildCoverGradientConfig } from '/@/renderer/features/visualizer/components/audiomotionanalyzer/use-visualizer-cover-gradient';

describe('buildCoverGradientConfig', () => {
    it('builds theme-appropriate fallback stops when no artwork color is available', () => {
        const dark = buildCoverGradientConfig(null, false);
        const light = buildCoverGradientConfig(null, true);
        expect(dark.bgColor).toBe('transparent');
        expect(light.bgColor).toBe('transparent');
        expect(dark.colorStops).toHaveLength(3);
        expect(light.colorStops).toHaveLength(3);
        expect(dark.colorStops[0].color).not.toBe(light.colorStops[0].color);
    });

    it('derives three ordered gradient stops from the extracted cover accent', () => {
        const dark = buildCoverGradientConfig('#3b82f6', false);
        const light = buildCoverGradientConfig('#1d4ed8', true);
        expect(dark.colorStops.map((s) => s.pos)).toEqual([0, 0.55, 1]);
        expect(dark.colorStops[1].color).toBe('#3b82f6');
        expect(light.colorStops[1].color).toBe('#1d4ed8');
    });
});

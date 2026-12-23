import { expect, it, vi } from 'vitest';

import {
    cacheWebWaveform,
    webWaveforms,
} from '/@/renderer/features/player/components/web-waveform-cache';

it('keeps bounded Web peaks and skips empty placeholder data', () => {
    webWaveforms.clear();
    const exportPeaks = vi.fn(() => [[0.7, 0.4]]);
    const source = { exportPeaks, getDecodedData: () => ({ duration: 240, length: 1920000 }) };
    cacheWebWaveform('empty', {
        exportPeaks,
        getDecodedData: () => ({ duration: 0.001, length: 1 }),
    });
    expect(exportPeaks).not.toHaveBeenCalled();
    for (let i = 0; i < 13; i++) cacheWebWaveform('song-' + i, source);
    expect(exportPeaks).toHaveBeenCalledWith({ channels: 2, maxLength: 2048 });
    expect(webWaveforms.get('song-0')).toBeUndefined();
    expect(webWaveforms.get('song-12')).toEqual({ duration: 240, peaks: [[0.7, 0.4]] });
});

// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

import { connectWebAudioEffects } from '/@/renderer/features/player/audio-player/web-audio-effects';
import { useSettingsStore } from '/@/renderer/store/settings.store';

it('applies live gain and compression to the existing graph until the player is disposed', () => {
    const param = () => ({ value: 0 });
    const gain = () => ({ connect: vi.fn(), gain: param() });
    const compressor = {
        attack: param(),
        connect: vi.fn(),
        knee: param(),
        ratio: param(),
        release: param(),
        threshold: param(),
    };
    const context = {
        createBiquadFilter: vi.fn(() => ({ ...gain(), frequency: param(), Q: param() })),
        createDynamicsCompressor: () => compressor,
        createGain: vi.fn(gain),
        destination: {},
    };
    const { actions, playback } = useSettingsStore.getState();
    const stop = connectWebAudioEffects(context as unknown as AudioContext, []);
    try {
        const [preamp, makeup] = context.createGain.mock.results.map((r) => r.value);
        const first = context.createBiquadFilter.mock.results[0].value;
        expect(first.frequency.value).toBe(playback.equalizer.bands[0].freq);
        actions.setSettings({
            playback: {
                compressor: { attack: 8, enabled: true, makeup: 6, ratio: 4 },
                equalizer: {
                    bands: playback.equalizer.bands.map((b) => ({ ...b, gain: 3 })),
                    enabled: true,
                    preamp: -6,
                },
            },
        });
        expect(first.gain.value).toBe(3);
        expect(preamp.gain.value).toBeCloseTo(0.501);
        expect(makeup.gain.value).toBeCloseTo(1.995);
        expect(compressor.attack.value).toBe(0.008);
        expect(compressor.ratio.value).toBe(4);
        actions.setSettings({
            playback: { compressor: { enabled: false }, equalizer: { enabled: false } },
        });
        expect(first.gain.value).toBe(0);
        expect(preamp.gain.value).toBe(1);
        expect(makeup.gain.value).toBe(1);
        expect(compressor.ratio.value).toBe(1);
        expect(context.createGain).toHaveBeenCalledTimes(2);
        stop();
        actions.setSettings({ playback: { equalizer: { enabled: true } } });
        expect(first.gain.value).toBe(0);
    } finally {
        stop();
        useSettingsStore.setState({ playback });
    }
});

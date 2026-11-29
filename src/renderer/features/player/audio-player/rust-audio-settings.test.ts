import { describe, expect, it, vi } from 'vitest';

const storeState = vi.hoisted(() => ({
    playback: {
        audioFadeOnStatusChange: true,
        compressor: {
            attack: 2000,
            enabled: true,
            knee: 2.83,
            makeup: 6,
            ratio: 4,
            release: 9000,
            threshold: -24,
        },
        equalizer: {
            bands: [],
            enabled: false,
            preamp: 0,
        },
        mpvProperties: {
            audioExclusiveMode: 'no' as const,
            audioSampleRateHz: 0,
            replayGainClip: true,
            replayGainFallbackDB: undefined,
            replayGainMode: 'no' as const,
            replayGainPreampDB: 0,
        },
        nativeAudioDeviceId: 'default',
        preservePitch: true,
    },
    player: {
        crossfadeDuration: 5,
        crossfadeStyle: 'equalPower',
        muted: false,
        speed: 1,
        transitionType: 'gapless',
        volume: 80,
    },
}));

vi.mock('/@/renderer/store', () => ({
    usePlayerStore: { getState: () => ({ player: storeState.player }) },
    useSettingsStore: { getState: () => ({ playback: storeState.playback }) },
}));

import { audioSettings } from './rust-audio-settings';

describe('rust-audio-settings', () => {
    it('clamps legacy compressor attack and release values to Rust bounds', () => {
        const result = audioSettings();
        expect(result.compressor.attack).toBe(1000);
        expect(result.compressor.release).toBe(5000);

        storeState.playback.compressor.attack = -5;
        storeState.playback.compressor.release = -10;
        const lowResult = audioSettings();
        expect(lowResult.compressor.attack).toBe(0);
        expect(lowResult.compressor.release).toBe(0);
    });
});

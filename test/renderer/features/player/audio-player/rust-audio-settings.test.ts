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
            replayGainFallbackDB: 12, // Legacy preferences must not override the engine startup gain.
            replayGainMode: 'no' as const,
            replayGainPreampDB: 0,
        },
        nativeAudioDeviceId: 'default',
        preservePitch: true,
        type: 'local',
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

import { audioSettings } from '/@/renderer/features/player/audio-player/rust-audio-settings';
import { audioSettingsSchema, audioTransitionSchema } from '/@/shared/backend/audio';

describe('rust-audio-settings', () => {
    it('passes automatic loudness normalization through the desktop bridge', () => {
        const properties = storeState.playback.mpvProperties;
        expect(audioSettings().replayGain?.mode).toBe('no');
        Object.assign(properties, { replayGainMode: 'auto' });
        try {
            expect(audioSettingsSchema.parse(audioSettings()).replayGain?.mode).toBe('auto');
            expect(audioSettings().replayGain).not.toHaveProperty('fallbackDb');
        } finally {
            properties.replayGainMode = 'no';
        }
    });

    it('accepts the opt-in smart transition across the desktop bridge', () => {
        storeState.player.transitionType = 'smart';
        expect(audioTransitionSchema.parse(audioSettings().transition).mode).toBe('smart');
        storeState.player.transitionType = 'gapless';
    });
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
    it('allows exclusive mode on Windows and explicit macOS devices, disabling it for macOS default', () => {
        storeState.playback.mpvProperties.audioExclusiveMode = 'yes' as unknown as 'no';
        storeState.playback.nativeAudioDeviceId = 'default';
        vi.stubGlobal('window', {
            api: { utils: { isMacOS: () => false, isWindows: () => false } },
        });
        expect(audioSettings().exclusive).toBe(false);

        vi.stubGlobal('window', {
            api: { utils: { isMacOS: () => true, isWindows: () => false } },
        });
        expect(audioSettings().exclusive).toBe(false);

        storeState.playback.nativeAudioDeviceId = 'USB_DAC_UID';
        expect(audioSettings().exclusive).toBe(true);

        storeState.playback.nativeAudioDeviceId = 'default';
        vi.stubGlobal('window', {
            api: { utils: { isMacOS: () => false, isWindows: () => true } },
        });
        expect(audioSettings().exclusive).toBe(true);
        expect(audioSettings().sampleRate).toBeUndefined();
        storeState.playback.mpvProperties.audioSampleRateHz = 96000;
        expect(audioSettings().sampleRate).toBe(96000);
        storeState.playback.type = 'dlna';
        expect(audioSettings().exclusive).toBe(false);
        storeState.playback.type = 'local';
        expect(audioSettings()).toMatchObject({ exclusive: true, sampleRate: 96000 });
        storeState.playback.mpvProperties.audioSampleRateHz = 0;
        vi.unstubAllGlobals();
        storeState.playback.mpvProperties.audioExclusiveMode = 'no';
    });
});

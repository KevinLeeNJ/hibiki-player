import { useMove } from '@mantine/hooks';
import { memo, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { settingOptions } from '../setting-option';
import { useAudioPresets } from './audio-presets';
import { EffectParameter } from './effect-parameter';

import { WebAudioContext } from '/@/renderer/features/player/context/webaudio-context';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { isDesktop } from '/@/renderer/platform/runtime';
import {
    type SettingsState,
    usePlaybackSettings,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { PlayerType } from '/@/shared/types/types';

type CompressorSettings = SettingsState['playback']['compressor'];
type EqSettingsType = SettingsState['playback']['equalizer'];

const BAND_LABELS = [
    '31.5',
    '63',
    '125',
    '250',
    '500',
    '1k',
    '2k',
    '3k',
    '4k',
    '6.3k',
    '10k',
    '16k',
];

const EQ_MIN = -12;
const EQ_MAX = 12;
const EQ_STEP = 0.5;

// ─── Built-in EQ presets ──────────────────────────────────────────────────────
const EQ_PRESETS: Record<string, number[]> = {
    Acoustic: [2, 2, 3, 2, 1, 0, 1, 2, 2, 2, 2, 1],
    'Bass Boost': [6, 5, 4, 2, 1, 0, 0, 0, 0, 0, 0, 0],
    'Bass Cut': [-6, -5, -4, -2, -1, 0, 0, 0, 0, 0, 0, 0],
    Classical: [0, 0, 0, 0, 0, 0, -1, -1, 0, 0, 0, -3],
    Electronic: [4, 3, 1, 0, -1, 0, 1, 0, 0, 2, 3, 4],
    Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    'Hip-Hop': [5, 4, 2, 1, 0, -1, 0, 1, 0, 1, 2, 3],
    Jazz: [2, 1, 0, 1, 2, 2, 1, 0, 0, 1, 2, 2],
    Loudness: [5, 3, 1, 0, -1, -2, -2, -1, 0, 1, 3, 6],
    Pop: [-1, 0, 2, 3, 3, 2, 0, -1, -1, 0, 0, 0],
    Rock: [3, 2, 1, 0, -1, 0, 1, 2, 2, 2, 3, 3],
    'Treble Boost': [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6],
    'Treble Cut': [0, 0, 0, 0, 0, 0, -1, -2, -3, -4, -5, -6],
    'V-Shape': [5, 3, 1, 0, -1, -2, -2, -1, 0, 1, 3, 5],
    'Vocal Boost': [-1, 0, 1, 2, 3, 4, 4, 3, 2, 1, 0, -1],
};

// ─── Built-in compressor presets ─────────────────────────────────────────────
type CompressorPreset = Omit<CompressorSettings, 'enabled'>;
const COMP_PRESETS: Record<string, CompressorPreset> = {
    Broadcast: { attack: 15, knee: 3, makeup: 6, ratio: 5, release: 200, threshold: -20 },
    Default: { attack: 20, knee: 2.83, makeup: 6, ratio: 4, release: 250, threshold: -24 },
    Gentle: { attack: 50, knee: 6, makeup: 2, ratio: 1.5, release: 500, threshold: -15 },
    Heavy: { attack: 10, knee: 2, makeup: 8, ratio: 8, release: 150, threshold: -30 },
    Light: { attack: 30, knee: 4, makeup: 3, ratio: 2, release: 400, threshold: -18 },
    Limiter: { attack: 1, knee: 1, makeup: 0, ratio: 20, release: 100, threshold: -3 },
    'Loud Master': { attack: 5, knee: 2, makeup: 10, ratio: 6, release: 100, threshold: -28 },
    Moderate: { attack: 20, knee: 3, makeup: 5, ratio: 4, release: 300, threshold: -24 },
};

const compressorParams = [
    {
        key: 'threshold',
        max: 0,
        min: -60,
        step: 1,
        title: 'setting.compressorThreshold',
        unit: 'dB',
    },
    { key: 'ratio', max: 20, min: 1, step: 0.5, title: 'setting.compressorRatio', unit: ':1' },
    { key: 'attack', max: 1000, min: 0.1, step: 1, title: 'setting.compressorAttack', unit: 'ms' },
    { key: 'release', max: 5000, min: 1, step: 10, title: 'setting.compressorRelease', unit: 'ms' },
    {
        key: 'makeup',
        max: 30,
        min: 0,
        step: 0.5,
        title: 'setting.compressorMakeupGain',
        unit: 'dB',
    },
    { key: 'knee', max: 10, min: 1, step: 0.5, title: 'setting.compressorKnee', unit: 'dB' },
] as const;

// ─── Vertical EQ band slider ──────────────────────────────────────────────────
// Mantine v8 does not include orientation="vertical" on Slider.
// We use useMove from @mantine/hooks (the Mantine-recommended approach for
// vertical sliders in v8) so drag direction is correct — dragging up
// increases the value, dragging down decreases it.
// Styling uses the same CSS variables as the existing Slider module CSS
// so it inherits the app theme correctly.
const TRACK_H = 120; // px — rendered height of the vertical track
const THUMB_R = 6; // px — thumb radius

function EqBandSlider({
    gain,
    label,
    onChangeEnd,
}: {
    freq: number;
    gain: number;
    label: string;
    onChangeEnd: (v: number) => void;
}) {
    // currentGain drives the live visual during dragging.
    // It is synced from the `gain` prop when external changes arrive
    // (preset applied, reset).
    const [currentGain, setCurrentGain] = useState(gain);
    const currentGainRef = useRef(currentGain);

    // Stable ref so onScrubEnd always calls the latest onChangeEnd even
    // though useMove's refCallback closes over the initial handlers object.
    const onChangeEndRef = useRef(onChangeEnd);

    useEffect(() => {
        setCurrentGain(gain);
        currentGainRef.current = gain;
    }, [gain]);

    useEffect(() => {
        onChangeEndRef.current = onChangeEnd;
    }, [onChangeEnd]);

    // handleMove must be stable (empty deps) so useMove's internal
    // refCallback is only created once and listeners are not re-bound
    // on every render.
    const handleMove = useCallback(({ y }: { x: number; y: number }) => {
        // useMove gives y=0 at the top of the element and y=1 at the bottom.
        // Invert so dragging upward increases the value.
        const raw = EQ_MAX - y * (EQ_MAX - EQ_MIN);
        const stepped = Math.round(raw / EQ_STEP) * EQ_STEP;
        const clamped = Math.max(EQ_MIN, Math.min(EQ_MAX, stepped));
        setCurrentGain(clamped);
        currentGainRef.current = clamped;
    }, []);

    const { active, ref } = useMove(handleMove, {
        onScrubEnd: () => {
            // Access ref so the latest onChangeEnd is called even though
            // this handler was captured in the initial closure.
            onChangeEndRef.current(currentGainRef.current);
        },
    });

    // Percentage from bottom: 0 = min (-12dB), 100 = max (+12dB)
    const thumbPct = ((currentGain - EQ_MIN) / (EQ_MAX - EQ_MIN)) * 100;
    const zeroPct = ((0 - EQ_MIN) / (EQ_MAX - EQ_MIN)) * 100; // 50 for ±12 range

    // Fill spans between zero line and thumb, regardless of direction
    const fillBottomPct = Math.min(thumbPct, zeroPct);
    const fillTopPct = 100 - Math.max(thumbPct, zeroPct);

    return (
        <Stack align="center" gap={4}>
            {/* Manual value input — keyed on gain prop so it remounts
            when an external change arrives (preset, reset) */}
            <NumberInput
                defaultValue={gain}
                hideControls
                key={gain}
                max={EQ_MAX}
                min={EQ_MIN}
                onBlur={(e) => {
                    const val = parseFloat(e.currentTarget.value);
                    if (!isNaN(val)) {
                        const clamped = Math.max(EQ_MIN, Math.min(EQ_MAX, val));
                        setCurrentGain(clamped);
                        currentGainRef.current = clamped;
                        onChangeEndRef.current(clamped);
                    }
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                }}
                size="xs"
                step={EQ_STEP}
                styles={{ input: { textAlign: 'center' } }}
                w={56}
            />

            {/* Vertical track — useMove attaches pointer listeners here */}
            <div
                ref={ref}
                style={{
                    background: 'var(--lg-slider-track-bg, var(--mantine-color-default-border))',
                    borderRadius: 'var(--lg-radius-pill, 999px)',
                    cursor: active ? 'grabbing' : 'grab',
                    height: TRACK_H,
                    position: 'relative',
                    userSelect: 'none',
                    width: 6,
                }}
            >
                {/* Coloured fill between the zero line and the thumb */}
                <div
                    style={{
                        background: 'var(--lg-slider-bar-bg, var(--theme-colors-primary-filled))',
                        borderRadius: 'var(--lg-radius-pill, 999px)',
                        bottom: `${fillBottomPct}%`,
                        left: 0,
                        position: 'absolute',
                        right: 0,
                        top: `${fillTopPct}%`,
                    }}
                />

                {/* Zero-line tick mark */}
                <div
                    style={{
                        background: 'var(--lg-divider-line, var(--mantine-color-gray-5))',
                        bottom: `${zeroPct}%`,
                        height: 1,
                        left: -3,
                        position: 'absolute',
                        right: -3,
                    }}
                />

                {/* Thumb — centre is at thumbPct% from the bottom */}
                <div
                    style={{
                        // bottom: calc(thumbPct% - THUMB_R) places the
                        // thumb centre exactly at thumbPct% of track height
                        background: 'var(--lg-slider-thumb-bg, var(--theme-colors-foreground))',
                        border: '1px solid var(--lg-slider-thumb-border, var(--theme-colors-border))',
                        borderRadius: 'var(--lg-radius-pill, 999px)',
                        bottom: `calc(${thumbPct}% - ${THUMB_R}px)`,
                        boxShadow: 'none',
                        height: THUMB_R * 2,
                        left: '50%',
                        pointerEvents: 'none',
                        position: 'absolute',
                        transform: 'translateX(-50%)',
                        width: THUMB_R * 2,
                    }}
                />
            </div>

            {/* Frequency label */}
            <Text isMuted size="xs" style={{ textAlign: 'center' }}>
                {label}
            </Text>
        </Stack>
    );
}

// ─── Main component ───────────────────────────────────────────────────────────
export const EqSettings = memo(() => {
    const { t } = useTranslation();
    const settings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();

    // Ref pattern to avoid stale closure when reading webAudio DSP nodes.
    // webAudio?.dsp is undefined at callback creation time; the closure
    // would capture that undefined even after AudioContext initialises.
    const webAudioContext = useContext(WebAudioContext);
    const webAudioContextRef = useRef(webAudioContext);
    useEffect(() => {
        webAudioContextRef.current = webAudioContext;
    }, [webAudioContext]);

    const applyFilters = useCallback(
        (eq: EqSettingsType, compressor: CompressorSettings) => {
            if (isDesktop()) {
                return;
            }

            // ── Web Audio player ──────────────────────────────────────────
            // Read from ref so we always get the current AudioContext state,
            // not the stale value captured when this callback was created.
            const dsp = webAudioContextRef.current.webAudio?.dsp;
            if (!dsp) return;

            // Mutations to Web Audio API AudioParam values are intentional
            // side effects on the live audio graph, not React state mutations.
            // eslint-disable-next-line react-hooks/immutability
            dsp.preampGain.gain.value = eq.enabled ? Math.pow(10, eq.preamp / 20) : 1;

            dsp.eqFilters.forEach((filter, i) => {
                const band = eq.bands[i];
                if (band) {
                    filter.gain.value = eq.enabled ? band.gain : 0;
                }
            });

            if (compressor.enabled) {
                dsp.compressor.threshold.value = compressor.threshold;
                dsp.compressor.ratio.value = compressor.ratio;
                dsp.compressor.attack.value = compressor.attack / 1000;
                dsp.compressor.release.value = compressor.release / 1000;
                dsp.compressor.knee.value = compressor.knee;
                dsp.compressorMakeup.gain.value = Math.pow(10, (compressor.makeup ?? 0) / 20);
            } else {
                dsp.compressor.threshold.value = 0;
                dsp.compressor.ratio.value = 1;
                dsp.compressor.attack.value = 0;
                dsp.compressor.release.value = 0.25;
                dsp.compressor.knee.value = 0;
                dsp.compressorMakeup.gain.value = 1;
            }
        },
        // webAudioContextRef is a stable ref that always holds the latest context value.
        [],
    );

    // Re-apply filters when switching to Web Audio so DSP nodes reflect
    // persisted settings immediately without requiring a slider interaction.
    useEffect(() => {
        if (settings.type === PlayerType.WEB) {
            applyFilters(settings.equalizer, settings.compressor);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings.type]);

    const { compressor, equalizer } = settings;
    const updateEq = (patch: Partial<EqSettingsType>) => {
        const next = { ...equalizer, ...patch };
        setSettings({ playback: { equalizer: next } });
        applyFilters(next, compressor);
    };
    const updateComp = (patch: Partial<CompressorSettings>) => {
        const next = { ...compressor, ...patch };
        setSettings({ playback: { compressor: next } });
        applyFilters(equalizer, next);
    };
    const handleBandChangeEnd = (index: number, gain: number) =>
        updateEq({
            bands: equalizer.bands.map((band, i) => (i === index ? { ...band, gain } : band)),
        });
    const applyGains = (gains: number[]) =>
        updateEq({
            bands: equalizer.bands.map((band, i) => ({ ...band, gain: gains[i] ?? 0 })),
            preamp: 0,
        });
    const eqPresets = useAudioPresets({
        apply: applyGains,
        builtIn: EQ_PRESETS,
        effect: 'equalizer',
        snapshot: () => equalizer.bands.map((band) => band.gain),
    });
    const compPresets = useAudioPresets<CompressorPreset>({
        apply: updateComp,
        builtIn: COMP_PRESETS,
        effect: 'compressor',
        snapshot: () => {
            const { attack, knee, makeup, ratio, release, threshold } = compressor;
            return { attack, knee, makeup, ratio, release, threshold };
        },
    });

    const option = settingOptions(t);
    const context = isDesktop()
        ? 'descriptionNative'
        : settings.type === PlayerType.LOCAL
          ? 'descriptionMpv'
          : 'descriptionWebAudio';
    const toggle = (
        key: 'compressor' | 'equalizer',
        update: (patch: { enabled: boolean }) => void,
    ): SettingOption => ({
        control: (
            <Switch
                checked={settings[key].enabled}
                onChange={(event) => update({ enabled: event.currentTarget.checked })}
            />
        ),
        description: t('setting.' + key, { context }),
        title: t('setting.' + key),
    });
    const eqOptions = [toggle('equalizer', updateEq)];
    if (equalizer.enabled) {
        eqOptions.push(
            ...eqPresets,
            option(
                'setting.equalizerPreamp',
                <EffectParameter
                    label={(v) => `${v > 0 ? '+' : ''}${v} dB`}
                    max={EQ_MAX}
                    min={EQ_MIN}
                    onChange={(preamp) =>
                        setSettings({ playback: { equalizer: { ...equalizer, preamp } } })
                    }
                    onCommit={(preamp) => updateEq({ preamp })}
                    step={EQ_STEP}
                    unit="dB"
                    value={equalizer.preamp}
                >
                    <Button onClick={() => applyGains([])} size="compact-md" variant="default">
                        {t('common.reset')}
                    </Button>
                </EffectParameter>,
            ),
        );
    }

    const compressorOptions = [toggle('compressor', updateComp)];
    if (compressor.enabled) {
        compressorOptions.push(...compPresets);
        for (const { key, title, ...range } of compressorParams) {
            compressorOptions.push(
                option(
                    title,
                    <EffectParameter
                        {...range}
                        onChange={(value) =>
                            setSettings({
                                playback: { compressor: { ...compressor, [key]: value } },
                            })
                        }
                        onCommit={(value) => updateComp({ [key]: value })}
                        value={compressor[key]}
                    />,
                ),
            );
        }
        compressorOptions.push({
            control: (
                <Button
                    onClick={() => updateComp(COMP_PRESETS.Default)}
                    size="compact-md"
                    variant="default"
                >
                    {t('common.resetToDefault')}
                </Button>
            ),
            description: t('setting.compressorReset', { context: 'description' }),
            title: t('common.reset'),
        });
    }

    const eqBandsExtra = settings.equalizer.enabled ? (
        <Stack gap="sm">
            <Stack gap="xs">
                <Text isNoSelect size="md">
                    {t('setting.equalizerBands')}
                </Text>
                <Text isMuted isNoSelect size="sm">
                    {t('setting.equalizerBands', { context: 'description' })}
                </Text>
            </Stack>
            <Group
                align="flex-end"
                gap="xs"
                justify="space-between"
                style={{ overflowX: 'auto' }}
                wrap="nowrap"
            >
                {settings.equalizer.bands.map((band, i) => (
                    <EqBandSlider
                        freq={band.freq}
                        gain={band.gain}
                        key={band.freq}
                        label={BAND_LABELS[i] ?? String(band.freq)}
                        onChangeEnd={(v) => handleBandChangeEnd(i, v)}
                    />
                ))}
            </Group>
        </Stack>
    ) : undefined;

    return (
        <>
            <SettingsSection extra={eqBandsExtra} options={eqOptions} />
            <SettingsSection options={compressorOptions} />
        </>
    );
});

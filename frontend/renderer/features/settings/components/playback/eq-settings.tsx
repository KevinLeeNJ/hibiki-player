import { useCallbackRef, useMove } from '@mantine/hooks';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { settingOptions } from '../setting-option';
import { useAudioPresets } from './audio-presets';
import { EffectParameter } from './effect-parameter';

import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import {
    type SettingsState,
    useSettingsStore,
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
    onChange,
}: {
    gain: number;
    label: string;
    onChange: (v: number) => void;
}) {
    const handleMove = useCallbackRef(({ y }: { x: number; y: number }) => {
        const raw = EQ_MAX - y * (EQ_MAX - EQ_MIN);
        const stepped = Math.round(raw / EQ_STEP) * EQ_STEP;
        const next = Math.max(EQ_MIN, Math.min(EQ_MAX, stepped));
        if (next !== gain) onChange(next);
    });
    const { active, ref } = useMove(handleMove);

    // Percentage from bottom: 0 = min (-12dB), 100 = max (+12dB)
    const thumbPct = ((gain - EQ_MIN) / (EQ_MAX - EQ_MIN)) * 100;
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
                        onChange(clamped);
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
                aria-label={`${label} EQ`}
                aria-orientation="vertical"
                aria-valuemax={EQ_MAX}
                aria-valuemin={EQ_MIN}
                aria-valuenow={gain}
                onKeyDown={(e) => {
                    let next: number | undefined;
                    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = gain + EQ_STEP;
                    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = gain - EQ_STEP;
                    else if (e.key === 'PageUp') next = gain + EQ_STEP * 2;
                    else if (e.key === 'PageDown') next = gain - EQ_STEP * 2;
                    else if (e.key === 'Home') next = EQ_MAX;
                    else if (e.key === 'End') next = EQ_MIN;
                    if (next !== undefined) {
                        e.preventDefault();
                        onChange(Math.max(EQ_MIN, Math.min(EQ_MAX, next)));
                    }
                }}
                ref={ref}
                role="slider"
                style={{
                    background: 'var(--slider-track-bg, var(--mantine-color-default-border))',
                    borderRadius: 'var(--radius-pill, 999px)',
                    cursor: active ? 'grabbing' : 'grab',
                    height: TRACK_H,
                    position: 'relative',
                    userSelect: 'none',
                    width: 6,
                }}
                tabIndex={0}
            >
                {/* Coloured fill between the zero line and the thumb */}
                <div
                    style={{
                        background: 'var(--slider-bar-bg, var(--theme-colors-primary-filled))',
                        borderRadius: 'var(--radius-pill, 999px)',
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
                        background: 'var(--divider-line, var(--mantine-color-gray-5))',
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
                        background: 'var(--slider-thumb-bg, var(--theme-colors-foreground))',
                        border: '1px solid var(--slider-thumb-border, var(--theme-colors-border))',
                        borderRadius: 'var(--radius-pill, 999px)',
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
    const isCasting = useSettingsStore((state) => state.playback.type === PlayerType.DLNA);
    const equalizer = useSettingsStore((state) => state.playback.equalizer);
    const compressor = useSettingsStore((state) => state.playback.compressor);
    const { setSettings } = useSettingsStoreActions();

    const updateEq = (patch: Partial<EqSettingsType>) =>
        setSettings({ playback: { equalizer: { ...equalizer, ...patch } } });
    const updateComp = (patch: Partial<CompressorSettings>) =>
        setSettings({ playback: { compressor: { ...compressor, ...patch } } });
    const handleBandChange = (index: number, gain: number) =>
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
    const toggle = (
        key: 'compressor' | 'equalizer',
        update: (patch: { enabled: boolean }) => void,
    ): SettingOption => ({
        control: (
            <Switch
                checked={key === 'equalizer' ? equalizer.enabled : compressor.enabled}
                disabled={isCasting}
                onChange={(event) => update({ enabled: event.currentTarget.checked })}
            />
        ),
        description: isCasting
            ? t('linkage.dlnaBypassedLocalDsp')
            : t('setting.' + key, { context: 'descriptionNative' }),
        title: t('setting.' + key),
    });
    const eqOptions = [toggle('equalizer', updateEq)];
    if (equalizer.enabled && !isCasting) {
        eqOptions.push(
            ...eqPresets,
            option(
                'setting.equalizerPreamp',
                <EffectParameter
                    label={(v) => `${v > 0 ? '+' : ''}${v} dB`}
                    max={EQ_MAX}
                    min={EQ_MIN}
                    onChange={(preamp) => updateEq({ preamp })}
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
    if (compressor.enabled && !isCasting) {
        compressorOptions.push(...compPresets);
        for (const { key, title, ...range } of compressorParams) {
            compressorOptions.push(
                option(
                    title,
                    <EffectParameter
                        {...range}
                        onChange={(value) => updateComp({ [key]: value })}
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

    const dlnaNotice = isCasting ? (
        <LinkageNotice
            actionLabel={t('linkage.stopDlnaCast')}
            message={t('linkage.dlnaBypassedLocalDsp')}
            onAction={() => void stopDlnaCast()}
        />
    ) : undefined;

    const eqBandsExtra =
        equalizer.enabled && !isCasting ? (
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
                    {equalizer.bands.map((band, i) => (
                        <EqBandSlider
                            gain={band.gain}
                            key={band.freq}
                            label={BAND_LABELS[i] ?? String(band.freq)}
                            onChange={(v) => handleBandChange(i, v)}
                        />
                    ))}
                </Group>
            </Stack>
        ) : undefined;

    return (
        <>
            <SettingsSection
                extra={dlnaNotice ?? eqBandsExtra}
                options={eqOptions}
                sectionId="playback-eq"
            />
            <SettingsSection options={compressorOptions} sectionId="playback-compressor" />
        </>
    );
});

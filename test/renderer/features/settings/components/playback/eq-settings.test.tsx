import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from 'react';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EqSettings } from '/@/renderer/features/settings/components/playback/eq-settings';

const { compressor, equalizer, update } = vi.hoisted(() => ({
    compressor: {
        attack: 12,
        enabled: true,
        knee: 4,
        makeup: 5,
        ratio: 7,
        release: 250,
        threshold: -22,
    },
    equalizer: {
        bands: [
            { freq: 32, gain: 3 },
            { freq: 64, gain: -2 },
        ],
        enabled: true,
        preamp: 2,
    },
    update: vi.fn(),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/platform/runtime', () => ({ isDesktop: () => true }));
vi.mock('/@/renderer/store/settings.store', () => ({
    useSettingsStore: (selector: (state: unknown) => unknown) =>
        selector({ playback: { compressor, equalizer } }),
    useSettingsStoreActions: () => ({ setSettings: update }),
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ extra, options }: { extra?: ReactNode; options: SettingOption[] }) => (
        <>
            {options.map(({ control, title }) => (
                <div key={title}>{control}</div>
            ))}
            {extra}
        </>
    ),
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('/@/shared/components/button/button', () => ({ Button: 'button' }));
vi.mock('/@/shared/components/number-input/number-input', () => ({
    NumberInput: ({ onBlur, value }: ComponentProps<'input'>) => (
        <input defaultValue={value} onBlur={onBlur} type="number" />
    ),
}));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: 'input' }));
vi.mock('/@/shared/components/slider/slider', () => ({ Slider: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));
vi.mock('/@/shared/components/text/text', () => ({ Text: 'span' }));
vi.mock('/@/shared/components/stack/stack', () => ({ Stack: 'div' }));
vi.mock('/@/shared/components/select/select', () => ({
    Select: ({
        onChange,
        placeholder,
    }: {
        onChange: (value: string) => void;
        placeholder: string;
    }) => <input aria-label={placeholder} onChange={(event) => onChange(event.target.value)} />,
}));

afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
});

describe('EQ and compressor controls', () => {
    it('keeps preset formats and separate storage keys', () => {
        render(<EqSettings />);
        const [eq, comp] = screen.getAllByPlaceholderText('setting.equalizerPresetNamePlaceholder');
        fireEvent.change(eq, { target: { value: '  Custom  ' } });
        fireEvent.keyDown(eq, { key: 'Enter' });
        fireEvent.change(comp, { target: { value: 'Custom' } });
        fireEvent.click(screen.getAllByText('common.save')[1]);
        expect(JSON.parse(localStorage.getItem('feishin_eq_custom_presets')!)).toEqual({
            Custom: [3, -2],
        });
        expect(JSON.parse(localStorage.getItem('feishin_comp_custom_presets')!)).toEqual({
            Custom: { attack: 12, knee: 4, makeup: 5, ratio: 7, release: 250, threshold: -22 },
        });
    });

    it('allows a saved EQ to override a built-in until deleted, filling missing gains with zero', () => {
        localStorage.setItem('feishin_eq_custom_presets', JSON.stringify({ Jazz: [5] }));
        render(<EqSettings />);
        const select = screen.getAllByLabelText('setting.equalizerPresetSelectPlaceholder')[0];
        fireEvent.change(select, { target: { value: 'Jazz' } });
        expect(update).toHaveBeenCalledWith({
            playback: {
                equalizer: {
                    ...equalizer,
                    bands: [
                        { freq: 32, gain: 5 },
                        { freq: 64, gain: 0 },
                    ],
                    preamp: 0,
                },
            },
        });
        fireEvent.change(screen.getByLabelText('setting.equalizerPresetDeletePlaceholder'), {
            target: { value: 'Jazz' },
        });
        fireEvent.change(select, { target: { value: '' } });
        fireEvent.change(select, { target: { value: 'Jazz' } });
        expect(update).toHaveBeenLastCalledWith({
            playback: {
                equalizer: {
                    ...equalizer,
                    bands: [
                        { freq: 32, gain: 2 },
                        { freq: 64, gain: 1 },
                    ],
                    preamp: 0,
                },
            },
        });
    });

    it('updates an EQ band while dragging before pointer release', async () => {
        const { container } = render(<EqSettings />);
        const track = container.querySelector<HTMLElement>('[style*="height: 120px"]')!;
        vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 6, 120));
        fireEvent.mouseDown(track, { clientX: 3, clientY: 30 });
        await act(async () => {
            await new Promise(requestAnimationFrame);
        });
        expect(update).toHaveBeenCalledWith({
            playback: {
                equalizer: { ...equalizer, bands: [{ freq: 32, gain: 6 }, equalizer.bands[1]] },
            },
        });
        fireEvent.mouseUp(document);
    });

    it('clamps preamp and threshold independently and resets compressor values without disabling it', () => {
        render(<EqSettings />);
        const [preamp, , , threshold] = screen.getAllByRole('spinbutton');
        fireEvent.blur(preamp, { target: { value: '20' } });
        expect(update).toHaveBeenLastCalledWith({
            playback: { equalizer: { ...equalizer, preamp: 12 } },
        });
        fireEvent.blur(threshold, { target: { value: '-81' } });
        expect(update).toHaveBeenLastCalledWith({
            playback: { compressor: { ...compressor, threshold: -60 } },
        });
        fireEvent.click(screen.getByText('common.resetToDefault'));
        expect(update).toHaveBeenLastCalledWith({
            playback: {
                compressor: {
                    attack: 20,
                    enabled: true,
                    knee: 2.83,
                    makeup: 6,
                    ratio: 4,
                    release: 250,
                    threshold: -24,
                },
            },
        });
    });
});

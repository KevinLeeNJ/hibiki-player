// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    lyricsSettings: {
        alignment: 'center' as const,
        delayMs: 0,
        enableAutoTranslation: false,
        enableFurigana: false,
        enableRomaji: false,
        fetch: true,
        fetchTranslation: false,
        followScrollAlignment: 0,
        ignoreTitleTranslation: true,
        preferLocalLyrics: false,
        showMatch: true,
        showProvider: true,
        sources: [],
        translationApiKey: '',
        translationApiProvider: null as null | string,
        translationTargetLanguage: 'en',
    },
    setSettings: vi.fn(),
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/i18n/i18n', () => ({
    languages: [{ label: 'English', value: 'en' }],
}));

vi.mock('/@/renderer/features/shared/components/list-config-menu', () => ({
    ListConfigBooleanControl: ({
        onChange,
        value,
    }: {
        onChange: (value: boolean) => void;
        value: boolean;
    }) => (
        <input
            checked={value}
            onChange={(e) => onChange(e.currentTarget.checked)}
            type="checkbox"
        />
    ),
    ListConfigTable: ({
        options,
    }: {
        options: Array<{ component: ReactNode; id: string; isHidden?: boolean; label: string }>;
    }) => (
        <div>
            {options
                .filter((opt) => !opt.isHidden)
                .map((opt) => (
                    <div data-testid={`option-${opt.id}`} key={opt.id}>
                        <span>{opt.label}</span>
                        {opt.component}
                    </div>
                ))}
        </div>
    ),
}));

vi.mock('/@/renderer/store', () => ({
    useLyricsDisplaySettings: () => ({
        fontSize: 24,
        fontSizeUnsync: 20,
        gapUnsync: 10,
        paddingLeft: 0,
        paddingRight: 0,
    }),
    useLyricsSettings: () => state.lyricsSettings,
    useSettingsStore: (selector: (s: { lyricsDisplay: Record<string, unknown> }) => unknown) =>
        selector({ lyricsDisplay: {} }),
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));

vi.mock('/@/shared/components/fieldset/fieldset', () => ({
    Fieldset: ({ children, legend }: { children: ReactNode; legend: string }) => (
        <fieldset>
            <legend>{legend}</legend>
            {children}
        </fieldset>
    ),
}));
vi.mock('/@/shared/components/multi-select/multi-select', () => ({ MultiSelect: () => null }));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/slider/slider', () => ({
    Slider: ({
        defaultValue,
        onChangeEnd,
    }: {
        defaultValue: number;
        onChangeEnd?: (value: number) => void;
    }) => (
        <input
            data-testid="lyrics-slider"
            defaultValue={defaultValue}
            onChange={(e) => onChangeEnd?.(Number(e.currentTarget.value))}
            type="number"
        />
    ),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));

import { LyricsSettingsForm } from '/@/renderer/features/lyrics/components/lyrics-settings-form';

describe('LyricsSettingsForm', () => {
    beforeEach(() => {
        state.setSettings.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('exposes live display controls including translation toggle and hides provider setup fields', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('option-fontSize')).toBeTruthy();
        expect(screen.getByTestId('option-padding')).toBeTruthy();
        expect(screen.getByTestId('option-alignment')).toBeTruthy();
        expect(screen.getByTestId('option-followScrollAlignment')).toBeTruthy();
        expect(screen.getByTestId('option-showMatch')).toBeTruthy();
        expect(screen.getByTestId('option-showProvider')).toBeTruthy();
        expect(screen.getByTestId('option-delayMs')).toBeTruthy();
        expect(screen.getByTestId('option-enableFurigana')).toBeTruthy();
        expect(screen.getByTestId('option-enableRomaji')).toBeTruthy();
        expect(screen.getByTestId('option-fetchTranslation')).toBeTruthy();

        expect(screen.queryByTestId('option-gapUnsync')).toBeNull();
        expect(screen.queryByTestId('option-fontSizeUnsync')).toBeNull();
        expect(screen.queryByTestId('option-paddingLeft')).toBeNull();
        expect(screen.queryByTestId('option-paddingRight')).toBeNull();
        expect(screen.queryByTestId('option-preferLocalLyrics')).toBeNull();
        expect(screen.queryByTestId('option-fetch')).toBeNull();
        expect(screen.queryByTestId('option-sources')).toBeNull();
        expect(screen.queryByTestId('option-ignoreTitleTranslation')).toBeNull();
        expect(screen.queryByTestId('option-enableAutoTranslation')).toBeNull();
        expect(screen.queryByTestId('option-translationTargetLanguage')).toBeNull();
        expect(screen.queryByTestId('option-translationApiProvider')).toBeNull();
        expect(screen.queryByTestId('option-translationApiKey')).toBeNull();
        expect(screen.queryByTestId('option-lineLeadTimeMs')).toBeNull();
    });

    it('toggles fetchTranslation from the quick lyrics settings form', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        const checkbox = screen
            .getByTestId('option-fetchTranslation')
            .querySelector('input[type="checkbox"]') as HTMLInputElement;
        fireEvent.click(checkbox);

        expect(state.setSettings).toHaveBeenCalledWith({
            lyrics: expect.objectContaining({ fetchTranslation: true }),
        });
    });

    it('updates fontSize and fontSizeUnsync together from the unified font size slider', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        const slider = screen
            .getByTestId('option-fontSize')
            .querySelector('input') as HTMLInputElement;
        fireEvent.change(slider, { target: { value: '32' } });

        expect(state.setSettings).toHaveBeenCalledWith({
            lyricsDisplay: {
                default: expect.objectContaining({ fontSize: 32, fontSizeUnsync: 32 }),
            },
        });
    });

    it('updates paddingLeft and paddingRight together from the unified padding slider', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        const slider = screen
            .getByTestId('option-padding')
            .querySelector('input') as HTMLInputElement;
        fireEvent.change(slider, { target: { value: '20' } });

        expect(state.setSettings).toHaveBeenCalledWith({
            lyricsDisplay: {
                default: expect.objectContaining({ paddingLeft: 20, paddingRight: 20 }),
            },
        });
    });

    it('exposes the unified delayMs offset everywhere and removes lineLeadTimeMs', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('option-delayMs')).toBeTruthy();
        expect(screen.queryByTestId('option-lineLeadTimeMs')).toBeNull();
    });
});

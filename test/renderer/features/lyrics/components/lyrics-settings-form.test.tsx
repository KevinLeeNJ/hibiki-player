// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    invalidateUpgradeableLyricsQueries: vi.fn(),
    isDesktop: true,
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
        sources: ['Netease'],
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
        isDesktop: () => state.isDesktop,
    };
});

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/i18n/i18n', () => ({
    languages: [{ label: 'English', value: 'en' }],
}));

vi.mock('/@/renderer/features/lyrics/api/lyrics-api', () => ({
    invalidateUpgradeableLyricsQueries: () => state.invalidateUpgradeableLyricsQueries(),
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
vi.mock('/@/shared/components/multi-select/multi-select', () => ({
    MultiSelect: ({
        onChange,
        value,
    }: {
        onChange?: (values: string[]) => void;
        value?: string[];
    }) => (
        <input
            data-testid="lyrics-sources-select"
            onChange={(e) => onChange?.(e.currentTarget.value.split(',').filter(Boolean))}
            value={(value ?? []).join(',')}
        />
    ),
}));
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
        state.isDesktop = true;
        state.lyricsSettings.fetch = true;
        state.lyricsSettings.translationApiProvider = null;
        state.lyricsSettings.sources = ['Netease'];
        state.setSettings.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('exposes provider, matching, timing, and display controls on desktop', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('option-preferLocalLyrics')).toBeTruthy();
        expect(screen.getByTestId('option-fetch')).toBeTruthy();
        expect(screen.getByTestId('option-sources')).toBeTruthy();
        expect(screen.getByTestId('option-delayMs')).toBeTruthy();
        expect(screen.getByTestId('option-enableFurigana')).toBeTruthy();
        expect(screen.getByTestId('option-enableRomaji')).toBeTruthy();
        expect(screen.getByTestId('option-fetchTranslation')).toBeTruthy();
        expect(screen.getByTestId('option-ignoreTitleTranslation')).toBeTruthy();
        expect(screen.getByTestId('option-fontSize')).toBeTruthy();
        expect(screen.getByTestId('option-fontSizeUnsync')).toBeTruthy();
        expect(screen.getByTestId('option-gapUnsync')).toBeTruthy();
        expect(screen.getByTestId('option-padding')).toBeTruthy();
        expect(screen.getByTestId('option-alignment')).toBeTruthy();
        expect(screen.getByTestId('option-followScrollAlignment')).toBeTruthy();
        expect(screen.getByTestId('option-showMatch')).toBeTruthy();
        expect(screen.getByTestId('option-showProvider')).toBeTruthy();
        expect(screen.getByTestId('option-translationApiProvider')).toBeTruthy();

        expect(screen.queryByTestId('option-translationTargetLanguage')).toBeNull();
        expect(screen.queryByTestId('option-translationApiKey')).toBeNull();
        expect(screen.queryByTestId('option-enableAutoTranslation')).toBeNull();
    });

    it('hides fetch-dependent controls when fetch is disabled and hides desktop controls on web', () => {
        state.lyricsSettings.fetch = false;
        const { rerender } = render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.queryByTestId('option-sources')).toBeNull();
        expect(screen.queryByTestId('option-fetchTranslation')).toBeNull();
        expect(screen.queryByTestId('option-ignoreTitleTranslation')).toBeNull();

        state.isDesktop = false;
        rerender(<LyricsSettingsForm settingsKey="default" />);
        expect(screen.queryByTestId('option-preferLocalLyrics')).toBeNull();
        expect(screen.queryByTestId('option-fetch')).toBeNull();
        expect(screen.queryByTestId('option-translationApiProvider')).toBeNull();
    });

    it('reveals cloud translation fields when a translation API provider is chosen', () => {
        state.lyricsSettings.translationApiProvider = 'Microsoft Azure';
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('option-translationTargetLanguage')).toBeTruthy();
        expect(screen.getByTestId('option-translationApiKey')).toBeTruthy();
        expect(screen.getByTestId('option-enableAutoTranslation')).toBeTruthy();
    });

    it('updates sources via the controlled MultiSelect', () => {
        render(<LyricsSettingsForm settingsKey="default" />);
        const input = screen.getByTestId('lyrics-sources-select') as HTMLInputElement;
        expect(input.value).toBe('Netease');

        fireEvent.change(input, { target: { value: 'Netease,LRCLIB' } });
        expect(state.setSettings).toHaveBeenCalledWith({
            lyrics: expect.objectContaining({ sources: ['Netease', 'LRCLIB'] }),
        });
    });

    it('updates fontSize, fontSizeUnsync, and gapUnsync independently', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        fireEvent.change(
            screen.getByTestId('option-fontSize').querySelector('input') as HTMLInputElement,
            { target: { value: '32' } },
        );
        expect(state.setSettings).toHaveBeenLastCalledWith({
            lyricsDisplay: {
                default: expect.objectContaining({ fontSize: 32, fontSizeUnsync: 20 }),
            },
        });

        fireEvent.change(
            screen.getByTestId('option-fontSizeUnsync').querySelector('input') as HTMLInputElement,
            { target: { value: '18' } },
        );
        expect(state.setSettings).toHaveBeenLastCalledWith({
            lyricsDisplay: {
                default: expect.objectContaining({ fontSize: 24, fontSizeUnsync: 18 }),
            },
        });

        fireEvent.change(
            screen.getByTestId('option-gapUnsync').querySelector('input') as HTMLInputElement,
            { target: { value: '16' } },
        );
        expect(state.setSettings).toHaveBeenLastCalledWith({
            lyricsDisplay: {
                default: expect.objectContaining({ gapUnsync: 16 }),
            },
        });
    });
});

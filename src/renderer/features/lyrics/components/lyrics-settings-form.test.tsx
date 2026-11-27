// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
    Reflect.set(window, 'api', {
        localSettings: { set: vi.fn() },
    });
    return {
        isElectron: true,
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
            translationApiProvider: null,
            translationTargetLanguage: 'en',
        },
        setSettings: vi.fn(),
    };
});

vi.mock('is-electron', () => ({
    default: () => state.isElectron,
}));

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
vi.mock('/@/shared/components/slider/slider', () => ({ Slider: () => null }));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));

import { LyricsSettingsForm } from './lyrics-settings-form';

describe('LyricsSettingsForm', () => {
    beforeEach(() => {
        state.isElectron = true;
        state.lyricsSettings.ignoreTitleTranslation = true;
        state.setSettings.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('renders the ignoreTitleTranslation toggle and updates the setting on change', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        const row = screen.getByTestId('option-ignoreTitleTranslation');
        const checkbox = row.querySelector('input[type="checkbox"]') as HTMLInputElement;

        expect(checkbox.checked).toBe(true);
        fireEvent.click(checkbox);

        expect(state.setSettings).toHaveBeenCalledWith({
            lyrics: expect.objectContaining({ ignoreTitleTranslation: false }),
        });
    });

    it('hides ignoreTitleTranslation outside Electron', () => {
        state.isElectron = false;

        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.queryByTestId('option-ignoreTitleTranslation')).toBeNull();
    });

    it('exposes the unified delayMs offset everywhere and removes lineLeadTimeMs', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('option-delayMs')).toBeTruthy();
        expect(screen.queryByTestId('option-lineLeadTimeMs')).toBeNull();

        cleanup();
        state.isElectron = false;
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('option-delayMs')).toBeTruthy();
        expect(screen.queryByTestId('option-lineLeadTimeMs')).toBeNull();
    });
});

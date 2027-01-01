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
    multiSelectData: [] as Array<{ label: string; value: string }>,
    setSettings: vi.fn(),
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => state.isDesktop,
    };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/i18n/i18n', () => ({ languages: [{ label: 'English', value: 'en' }] }));
vi.mock('/@/renderer/features/lyrics/api/lyrics-api', () => ({
    invalidateUpgradeableLyricsQueries: () => state.invalidateUpgradeableLyricsQueries(),
}));
vi.mock('/@/renderer/features/settings/components/primitives/quick-settings-shell', () => ({
    QuickSettingsShell: ({ children, title }: { children: ReactNode; title: string }) => (
        <div data-testid="quick-settings-shell">
            <h1>{title}</h1>
            {children}
        </div>
    ),
}));
vi.mock('/@/renderer/features/settings/components/primitives/setting-card', () => ({
    SettingCard: ({ children, title }: { children: ReactNode; title?: string }) => (
        <section>
            {title && <h2>{title}</h2>}
            {children}
        </section>
    ),
}));
vi.mock('/@/renderer/features/settings/components/primitives/setting-row', () => ({
    SettingRow: ({ control, title }: { control: ReactNode; title: string }) => (
        <div data-testid={`row-${title}`}>
            <span>{title}</span>
            {control}
        </div>
    ),
}));
vi.mock('/@/renderer/features/settings/components/primitives/collapsible-advanced', () => ({
    CollapsibleAdvanced: ({ children, label }: { children: ReactNode; label: string }) => (
        <section data-testid="advanced-options">
            <span>{label}</span>
            {children}
        </section>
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
vi.mock('/@/shared/components/multi-select/multi-select', () => ({
    MultiSelect: ({
        data,
        onChange,
        value,
    }: {
        data?: Array<{ label: string; value: string }>;
        onChange?: (values: string[]) => void;
        value?: string[];
    }) => {
        state.multiSelectData = data ?? [];
        return (
            <input
                data-testid="lyrics-sources-select"
                onChange={(e) => onChange?.(e.currentTarget.value.split(',').filter(Boolean))}
                value={(value ?? []).join(',')}
            />
        );
    },
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/password-input/password-input', () => ({
    PasswordInput: ({
        onChange,
        value,
    }: {
        onChange?: (e: { currentTarget: { value: string } }) => void;
        value?: string;
    }) => (
        <input
            onChange={(e) => onChange?.({ currentTarget: { value: e.currentTarget.value } })}
            type="password"
            value={value ?? ''}
        />
    ),
}));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({
        checked,
        onChange,
    }: {
        checked?: boolean;
        onChange?: (e: { currentTarget: { checked: boolean } }) => void;
    }) => (
        <input
            checked={Boolean(checked)}
            onChange={(e) => onChange?.({ currentTarget: { checked: e.currentTarget.checked } })}
            type="checkbox"
        />
    ),
}));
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
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));

import { LyricsSettingsForm } from '/@/renderer/features/lyrics/components/lyrics-settings-form';

describe('LyricsSettingsForm', () => {
    beforeEach(() => {
        state.isDesktop = true;
        state.lyricsSettings.fetch = true;
        state.lyricsSettings.translationApiProvider = null;
        state.lyricsSettings.sources = ['Netease'];
        state.multiSelectData = [];
        state.setSettings.mockReset();
    });

    afterEach(cleanup);

    it('renders unified shell with essential controls and collapsible advanced section', () => {
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('quick-settings-shell')).toBeTruthy();
        expect(screen.getByTestId('advanced-options')).toBeTruthy();
        expect(screen.getByTestId('row-setting.preferLocalLyrics')).toBeTruthy();
        expect(screen.getByTestId('row-setting.lyricFetch')).toBeTruthy();
        expect(screen.getByTestId('row-setting.lyricFetchProvider')).toBeTruthy();
        expect(screen.getByTestId('row-setting.lyricOffset')).toBeTruthy();
        expect(screen.getByTestId('row-setting.ignoreTitleTranslation')).toBeTruthy();
        expect(screen.getByTestId('row-setting.translationApiProvider')).toBeTruthy();
        expect(screen.queryByTestId('row-setting.translationTargetLanguage')).toBeNull();
        expect(screen.queryByTestId('row-setting.translationApiKey')).toBeNull();
        expect(screen.queryByTestId('row-setting.enableAutoTranslation')).toBeNull();

        expect(state.multiSelectData).toEqual(
            expect.arrayContaining([
                { label: 'setting.lyricProvider.netease', value: 'NetEase' },
                { label: 'setting.lyricProvider.lrclib', value: 'lrclib.net' },
            ]),
        );
    });

    it('hides fetch-dependent controls when fetch is disabled and hides desktop controls on web', () => {
        state.lyricsSettings.fetch = false;
        const { rerender } = render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.queryByTestId('row-setting.lyricFetchProvider')).toBeNull();
        expect(screen.queryByTestId('row-setting.fetchTranslation')).toBeNull();
        expect(screen.queryByTestId('row-setting.ignoreTitleTranslation')).toBeNull();

        state.isDesktop = false;
        rerender(<LyricsSettingsForm settingsKey="default" />);
        expect(screen.queryByTestId('row-setting.preferLocalLyrics')).toBeNull();
        expect(screen.queryByTestId('row-setting.lyricFetch')).toBeNull();
        expect(screen.queryByTestId('row-setting.translationApiProvider')).toBeNull();
    });

    it('reveals cloud translation fields when a translation API provider is chosen', () => {
        state.lyricsSettings.translationApiProvider = 'Microsoft Azure';
        render(<LyricsSettingsForm settingsKey="default" />);

        expect(screen.getByTestId('row-setting.translationTargetLanguage')).toBeTruthy();
        expect(screen.getByTestId('row-setting.translationApiKey')).toBeTruthy();
        expect(screen.getByTestId('row-setting.enableAutoTranslation')).toBeTruthy();
    });

    it('updates sources via the controlled MultiSelect', () => {
        render(<LyricsSettingsForm settingsKey="default" />);
        const input = screen.getByTestId('lyrics-sources-select') as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'NetEase,lrclib.net' } });
        expect(state.setSettings).toHaveBeenCalledWith({
            lyrics: expect.objectContaining({ sources: ['NetEase', 'lrclib.net'] }),
        });
    });

    it('updates synchronized and unsynchronized display sliders independently', () => {
        render(<LyricsSettingsForm settingsKey="default" />);
        const sliders = screen.getAllByTestId('lyrics-slider');
        fireEvent.change(sliders[0], { target: { value: '32' } });
        expect(state.setSettings).toHaveBeenLastCalledWith({
            lyricsDisplay: {
                default: expect.objectContaining({ fontSize: 32, fontSizeUnsync: 20 }),
            },
        });
    });
});

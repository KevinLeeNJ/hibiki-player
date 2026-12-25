// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';

const state = vi.hoisted(() => ({
    isElectron: false,
    lyricsSettings: {
        alignment: 'center' as const,
        delayMs: 0,
        enableAutoTranslation: false,
        enableFurigana: false,
        enableRomaji: false,
        fetch: true,
        fetchTranslation: false,
        followScrollAlignment: 0,
        ignoreTitleTranslation: false,
        preferLocalLyrics: false,
        showMatch: false,
        showProvider: false,
        sources: [],
        translationApiKey: '',
        translationApiProvider: null as null | string,
        translationTargetLanguage: 'en',
    },
    multiSelectData: [] as Array<{ label: string; value: string }>,
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => state.isElectron,
    };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/i18n/i18n', () => ({ languages: [{ label: 'English', value: 'en' }] }));
vi.mock('/@/renderer/features/lyrics/api/lyrics-api', () => ({
    invalidateUpgradeableLyricsQueries: vi.fn(),
}));
vi.mock('/@/renderer/features/settings/components/primitives/setting-card', () => ({
    SettingCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/renderer/features/settings/components/primitives/setting-row', () => ({
    SettingRow: ({ control, title }: { control: ReactNode; title: string }) => (
        <div>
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
    useLyricsSettings: () => state.lyricsSettings,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/multi-select/multi-select', () => ({
    MultiSelect: ({ data }: { data?: Array<{ label: string; value: string }> }) => {
        state.multiSelectData = data ?? [];
        return <div data-testid="lyric-provider-select" />;
    },
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/password-input/password-input', () => ({
    PasswordInput: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));

import { LyricSettings } from '/@/renderer/features/settings/components/general/lyric-settings';

describe('LyricSettings', () => {
    beforeEach(() => {
        useSettingSearchStore.setState({ search: '' });
        state.isElectron = true;
        state.lyricsSettings.fetch = true;
        state.lyricsSettings.translationApiProvider = 'Microsoft Azure';
        state.multiSelectData = [];
    });

    afterEach(cleanup);

    it('uses localized lyric provider labels and groups advanced controls', () => {
        render(<LyricSettings />);

        expect(screen.getByText('setting.lyricFetch')).toBeTruthy();
        expect(screen.getByText('setting.lyricFetchProvider')).toBeTruthy();
        expect(screen.getByText('setting.enableFurigana')).toBeTruthy();
        expect(screen.getByText('setting.enableRomaji')).toBeTruthy();
        expect(screen.getByTestId('advanced-options')).toBeTruthy();
        expect(screen.getByText('setting.lyricOffset')).toBeTruthy();
        expect(screen.getByText('setting.ignoreTitleTranslation')).toBeTruthy();
        expect(screen.getByText('setting.translationApiProvider')).toBeTruthy();
        expect(screen.getByText('setting.translationTargetLanguage')).toBeTruthy();
        expect(screen.getByText('setting.translationApiKey')).toBeTruthy();
        expect(screen.getByText('setting.enableAutoTranslation')).toBeTruthy();

        expect(state.multiSelectData).toEqual(
            expect.arrayContaining([
                { label: 'setting.lyricProvider.netease', value: 'NetEase' },
                { label: 'setting.lyricProvider.qqMusic', value: 'QQ Music' },
                { label: 'setting.lyricProvider.kugou', value: 'Kugou' },
                { label: 'setting.lyricProvider.lrclib', value: 'lrclib.net' },
                { label: 'setting.lyricProvider.genius', value: 'Genius' },
                { label: 'setting.lyricProvider.simpmusic', value: 'SimpMusic' },
            ]),
        );
    });

    it('hides fetch-dependent sources and translation matching when fetching is disabled', () => {
        state.lyricsSettings.fetch = false;

        render(<LyricSettings />);

        expect(screen.getByText('setting.lyricFetch')).toBeTruthy();
        expect(screen.getByText('setting.enableFurigana')).toBeTruthy();
        expect(screen.getByText('setting.lyricOffset')).toBeTruthy();
        expect(screen.queryByText('setting.lyricFetchProvider')).toBeNull();
        expect(screen.queryByText('setting.fetchTranslation')).toBeNull();
        expect(screen.queryByText('setting.ignoreTitleTranslation')).toBeNull();
    });

    it('hides cloud translation details until a provider is selected', () => {
        state.lyricsSettings.translationApiProvider = null;

        render(<LyricSettings />);

        expect(screen.getByText('setting.translationApiProvider')).toBeTruthy();
        expect(screen.queryByText('setting.translationTargetLanguage')).toBeNull();
        expect(screen.queryByText('setting.translationApiKey')).toBeNull();
        expect(screen.queryByText('setting.enableAutoTranslation')).toBeNull();
    });
});

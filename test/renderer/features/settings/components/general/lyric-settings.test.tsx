// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options.filter((opt) => !opt.isHidden).map((opt) => <div key={opt.title}>{opt.title}</div>),
}));
vi.mock('/@/renderer/store', () => ({
    useLyricsSettings: () => state.lyricsSettings,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/multi-select/multi-select', () => ({ MultiSelect: () => null }));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));

import { LyricSettings } from '/@/renderer/features/settings/components/general/lyric-settings';

describe('LyricSettings', () => {
    beforeEach(() => {
        state.isElectron = true;
        state.lyricsSettings.fetch = true;
        state.lyricsSettings.translationApiProvider = 'Microsoft Azure';
    });

    afterEach(cleanup);

    it('focuses on sources, pronunciation, timing, and translation without display controls', () => {
        render(<LyricSettings />);

        expect(screen.getByText('setting.lyricFetch')).toBeTruthy();
        expect(screen.getByText('setting.lyricFetchProvider')).toBeTruthy();
        expect(screen.getByText('setting.enableFurigana')).toBeTruthy();
        expect(screen.getByText('setting.enableRomaji')).toBeTruthy();
        expect(screen.getByText('setting.lyricOffset')).toBeTruthy();
        expect(screen.getByText('setting.translationApiProvider')).toBeTruthy();
        expect(screen.getByText('setting.translationTargetLanguage')).toBeTruthy();
        expect(screen.getByText('setting.translationApiKey')).toBeTruthy();
        expect(screen.getByText('setting.enableAutoTranslation')).toBeTruthy();

        expect(screen.queryByText('page.fullscreenPlayer.config.lyricAlignment')).toBeNull();
        expect(
            screen.queryByText('page.fullscreenPlayer.config.lyricFollowScrollAlignment'),
        ).toBeNull();
        expect(screen.queryByText('page.fullscreenPlayer.config.showLyricMatch')).toBeNull();
        expect(screen.queryByText('page.fullscreenPlayer.config.showLyricProvider')).toBeNull();
        expect(screen.queryByText('page.fullscreenPlayer.config.lyricSize')).toBeNull();
        expect(screen.queryByText('page.fullscreenPlayer.config.lyricPaddingLeft')).toBeNull();
        expect(screen.queryByText('page.fullscreenPlayer.config.lyricPaddingRight')).toBeNull();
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

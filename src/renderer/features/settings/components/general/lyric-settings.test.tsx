// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('is-electron', () => ({ default: () => false }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/i18n/i18n', () => ({ languages: [{ label: 'English', value: 'en' }] }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options.filter((opt) => !opt.isHidden).map((opt) => <div key={opt.title}>{opt.title}</div>),
}));
vi.mock('/@/renderer/store', () => ({
    useLyricsDisplaySettings: () => ({
        fontSize: 24,
        fontSizeUnsync: 24,
        gapUnsync: 24,
        paddingLeft: 0,
        paddingRight: 0,
    }),
    useLyricsSettings: () => ({
        alignment: 'center',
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
        translationApiProvider: null,
        translationTargetLanguage: 'en',
    }),
    useSettingsStore: (selector: (s: { lyricsDisplay: Record<string, unknown> }) => unknown) =>
        selector({ lyricsDisplay: {} }),
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/multi-select/multi-select', () => ({ MultiSelect: () => null }));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/slider/slider', () => ({ Slider: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));

import { LyricSettings } from './lyric-settings';

describe('LyricSettings', () => {
    afterEach(cleanup);

    it('exposes alignment, followScrollAlignment, match/provider toggles, and lyricsDisplay controls in main settings', () => {
        render(<LyricSettings />);

        expect(screen.getByText('page.fullscreenPlayer.config.lyricAlignment')).toBeTruthy();
        expect(
            screen.getByText('page.fullscreenPlayer.config.lyricFollowScrollAlignment'),
        ).toBeTruthy();
        expect(screen.getByText('page.fullscreenPlayer.config.showLyricMatch')).toBeTruthy();
        expect(screen.getByText('page.fullscreenPlayer.config.showLyricProvider')).toBeTruthy();
        expect(
            screen.getByText(
                'page.fullscreenPlayer.config.lyricSize (page.fullscreenPlayer.config.synchronized)',
            ),
        ).toBeTruthy();
        expect(screen.getByText('page.fullscreenPlayer.config.lyricPaddingLeft')).toBeTruthy();
        expect(screen.getByText('page.fullscreenPlayer.config.lyricPaddingRight')).toBeTruthy();
    });
});

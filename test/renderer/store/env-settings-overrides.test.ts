// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getEnvSettingsOverrides } from '/@/renderer/store/env-settings-overrides';
import { useSettingsStore } from '/@/renderer/store/settings.store';

describe('getEnvSettingsOverrides', () => {
    const keys = [
        'FS_GENERAL_ACCENT',
        'FS_GENERAL_SIDEBAR_IMAGE_EXPAND',
        'FS_GENERAL_HOME_FEATURE_STYLE',
        'FS_GENERAL_SIDEBAR_COLLAPSE_SHARED',
        'FS_GENERAL_THEME_DARK',
        'FS_GENERAL_THEME_LIGHT',
    ] as const;

    afterEach(() => {
        for (const key of keys) {
            vi.unstubAllGlobals();
            delete (window as unknown as Record<string, unknown>)[key];
        }
    });

    it('maps FS_GENERAL_SIDEBAR_IMAGE_EXPAND to general.sidebarImageEnabled, preserves accent overrides, and ignores removed dead env vars', () => {
        const win = window as unknown as Record<string, unknown>;
        win.FS_GENERAL_ACCENT = 'rgb(10, 20, 30)';
        win.FS_GENERAL_SIDEBAR_IMAGE_EXPAND = 'false';
        win.FS_GENERAL_HOME_FEATURE_STYLE = 'multiple';
        win.FS_GENERAL_SIDEBAR_COLLAPSE_SHARED = 'true';
        win.FS_GENERAL_THEME_DARK = 'dracula';
        win.FS_GENERAL_THEME_LIGHT = 'githubLight';

        const overrides = getEnvSettingsOverrides();
        expect(overrides.general?.accent).toBe('rgb(10, 20, 30)');
        expect(overrides.general?.sidebarImageEnabled).toBe(false);
        expect('homeFeatureStyle' in (overrides.general ?? {})).toBe(false);
        expect('sidebarCollapseShared' in (overrides.general ?? {})).toBe(false);
        expect('themeDark' in (overrides.general ?? {})).toBe(false);
        expect('themeLight' in (overrides.general ?? {})).toBe(false);
    });

    it('defaults nativeAudioDeviceId to default and omits removed legacy theme/device fields', () => {
        const state = useSettingsStore.getState();

        expect(state.playback.nativeAudioDeviceId).toBe('default');
        expect('audioDeviceId' in state.playback).toBe(false);
        expect('mpvAudioDeviceId' in state.playback).toBe(false);
        expect('themeDark' in state.general).toBe(false);
        expect('themeLight' in state.general).toBe(false);
    });

    it('merges nested keys and preserves parser-specific empty values and ranges', () => {
        vi.stubGlobal('FS_LYRICS_PADDING_LEFT', '26');
        vi.stubGlobal('FS_LYRICS_PADDING_RIGHT', '2.6');
        vi.stubGlobal('FS_LYRICS_FOLLOW_SCROLL_ALIGNMENT', '-80');
        vi.stubGlobal('FS_GENERAL_LANGUAGE', '');
        vi.stubGlobal('FS_GENERAL_THEME', ' defaultDark ');
        vi.stubGlobal('FS_GENERAL_PATH_REPLACE', '');
        vi.stubGlobal('FS_PLAYBACK_SCROBBLE_NOTIFY', 'false');
        vi.stubGlobal('FS_PLAYBACK_SCROBBLE_ENABLED', '1');
        vi.stubGlobal('FS_FONT_SYSTEM', '');
        vi.stubGlobal('FS_FONT_BUILT_IN', '${FS_FONT_BUILT_IN}');
        const result = getEnvSettingsOverrides();
        expect(result.lyricsDisplay?.default).toEqual({ paddingLeft: 20, paddingRight: 3 });
        expect(result.lyrics?.followScrollAlignment).toBe(-50);
        expect(result.general).toEqual({ pathReplace: '', theme: 'defaultDark' });
        expect(result.playback?.scrobble).toEqual({ enabled: true, notify: false });
        expect(result.font).toEqual({ system: null });
    });
});

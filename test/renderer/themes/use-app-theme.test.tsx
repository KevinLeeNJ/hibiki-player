// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { useAppTheme, useAppThemeColors } from '/@/renderer/themes/use-app-theme';
import { setCustomThemeRegistry } from '/@/shared/themes/app-theme';
import { AppTheme } from '/@/shared/themes/app-theme-types';
import { resolveThemePrimaryColor } from '/@/shared/themes/resolve-primary-color';
import { FontType } from '/@/shared/types/types';

const settingsMock = {
    accent: 'rgb(53, 116, 252)',
    customThemes: {},
    font: {
        builtIn: 'System UI',
        custom: null,
        system: null,
        type: FontType.BUILT_IN,
    },
    language: 'en',
    nativeImageAspect: false,
    themeSettings: {
        followSystemTheme: false,
        primaryShade: 6,
        theme: 'defaultDark' as AppTheme | string,
        useThemeAccentColor: false,
        useThemePrimaryShade: true,
    },
};

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => null,
}));

vi.mock('/@/renderer/store/custom-themes.store', () => ({
    useCustomThemes: () => settingsMock.customThemes,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useAccent: () => settingsMock.accent,
    useFontSettings: () => settingsMock.font,
    useLanguage: () => settingsMock.language,
    useNativeAspectRatio: () => settingsMock.nativeImageAspect,
    useThemeSettings: () => settingsMock.themeSettings,
}));

describe('useAppTheme & resolveThemePrimaryColor (UI-001)', () => {
    beforeEach(() => {
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                addListener: vi.fn(),
                matches: query.includes('dark'),
                media: query,
                removeListener: vi.fn(),
            }),
            writable: true,
        });

        document.documentElement.style.removeProperty('--theme-colors-primary');
        document.getElementById('theme-variables')?.remove();
        document.getElementById('theme-inline-styles')?.remove();
        setCustomThemeRegistry({});

        settingsMock.accent = 'rgb(53, 116, 252)';
        settingsMock.themeSettings = {
            followSystemTheme: false,
            primaryShade: 6,
            theme: AppTheme.DEFAULT_DARK,
            useThemeAccentColor: false,
            useThemePrimaryShade: true,
        };
    });

    afterEach(() => {
        cleanup();
        setCustomThemeRegistry({});
    });

    it('uses neutral-first --lg-theme-accent for defaultDark even when legacy blue defaults exist', () => {
        const { result } = renderHook(() => useAppTheme());
        const { result: colorsResult } = renderHook(() => useAppThemeColors());

        expect(result.current.mode).toBe('dark');
        expect(document.documentElement.style.getPropertyValue('--theme-colors-primary')).toBe(
            'var(--lg-theme-accent)',
        );
        expect(document.getElementById('theme-variables')?.textContent).toContain(
            '--theme-colors-primary: var(--lg-theme-accent);',
        );
        expect(colorsResult.current.color['--theme-colors-primary']).toBe('rgb(245, 245, 245)');
        expect(
            resolveThemePrimaryColor(AppTheme.DEFAULT_DARK, {
                accent: 'rgb(53, 116, 252)',
                primaryShade: 6,
                useThemeAccentColor: false,
                useThemePrimaryShade: true,
            }),
        ).toBe('#e7e7e7');
    });

    it('uses neutral-first --lg-theme-accent for defaultLight when useThemeAccentColor is true or false', () => {
        settingsMock.themeSettings.theme = AppTheme.DEFAULT_LIGHT;
        settingsMock.themeSettings.useThemeAccentColor = true;

        const { rerender, result } = renderHook(() => useAppTheme());
        const { result: colorsResult } = renderHook(() => useAppThemeColors());

        expect(result.current.mode).toBe('light');
        expect(document.documentElement.style.getPropertyValue('--theme-colors-primary')).toBe(
            'var(--lg-theme-accent)',
        );
        expect(colorsResult.current.color['--theme-colors-primary']).toBe('rgb(24, 24, 24)');
        expect(
            resolveThemePrimaryColor(AppTheme.DEFAULT_LIGHT, {
                accent: 'rgb(53, 116, 252)',
                primaryShade: 6,
                useThemeAccentColor: true,
                useThemePrimaryShade: true,
            }),
        ).toBe('#181818');

        settingsMock.themeSettings.useThemeAccentColor = false;
        rerender();
        expect(document.documentElement.style.getPropertyValue('--theme-colors-primary')).toBe(
            'var(--lg-theme-accent)',
        );
    });

    it('preserves explicit custom accent colors instead of forcing --lg-theme-accent', () => {
        settingsMock.accent = '#e11d48';
        settingsMock.themeSettings.useThemeAccentColor = false;

        renderHook(() => useAppTheme());
        const { result: colorsResult } = renderHook(() => useAppThemeColors());

        const expected = resolveThemePrimaryColor(AppTheme.DEFAULT_DARK, {
            accent: '#e11d48',
            primaryShade: 6,
            useThemeAccentColor: false,
            useThemePrimaryShade: true,
        });

        expect(document.documentElement.style.getPropertyValue('--theme-colors-primary')).toBe(
            expected,
        );
        expect(document.documentElement.style.getPropertyValue('--theme-colors-primary')).not.toBe(
            'var(--lg-theme-accent)',
        );
        expect(colorsResult.current.color['--theme-colors-primary']).toBe('#e11d48');
    });

    it('restores cover-driven ink after leaving a custom accent', () => {
        settingsMock.accent = '#ff3366';
        const { rerender } = renderHook(() => useAppTheme());
        const root = document.documentElement;
        expect(root.hasAttribute('data-custom-accent')).toBe(true);
        expect(root.style.getPropertyValue('--accent-contrast')).toBe('#000');
        settingsMock.themeSettings.useThemeAccentColor = true;
        rerender();
        expect(root.hasAttribute('data-custom-accent')).toBe(false);
        expect(root.style.getPropertyValue('--accent-contrast')).toBe('');
        expect(root.style.getPropertyValue('--theme-colors-primary')).toBe(
            'var(--lg-theme-accent)',
        );
    });

    it('preserves custom theme primary colors when a custom theme is active', () => {
        setCustomThemeRegistry({
            'custom-forest': {
                colors: {
                    primary: '#10b981',
                },
                mode: 'dark',
            },
        });
        settingsMock.themeSettings.theme = 'custom-forest';
        settingsMock.themeSettings.useThemeAccentColor = true;

        renderHook(() => useAppTheme());
        const { result: colorsResult } = renderHook(() => useAppThemeColors());

        const expected = resolveThemePrimaryColor('custom-forest' as AppTheme, {
            accent: 'rgb(53, 116, 252)',
            primaryShade: 6,
            useThemeAccentColor: true,
            useThemePrimaryShade: true,
        });

        expect(document.documentElement.style.getPropertyValue('--theme-colors-primary')).toBe(
            expected,
        );
        expect(document.documentElement.style.getPropertyValue('--theme-colors-primary')).not.toBe(
            'var(--lg-theme-accent)',
        );
        expect(colorsResult.current.color['--theme-colors-primary']).toBe('#10b981');
    });
});

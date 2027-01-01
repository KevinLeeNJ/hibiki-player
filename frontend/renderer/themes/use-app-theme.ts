import type { MantineThemeOverride } from '@mantine/core';

import { generateColors } from '@mantine/colors-generator';
import { useMantineColorScheme } from '@mantine/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useCustomThemes } from '/@/renderer/store/custom-themes.store';
import {
    useAccent,
    useFontSettings,
    useLanguage,
    useNativeAspectRatio,
    useThemeSettings,
} from '/@/renderer/store/settings.store';
import { getContrastRatio, parseColorToRgb } from '/@/renderer/themes/adaptive-accent';
import { buildContentFontFamily, resolveBuiltInFontPrimary } from '/@/renderer/themes/font-stack';
import { createMantineTheme } from '/@/renderer/themes/mantine-theme';
import { getAppTheme, normalizeThemeId } from '/@/shared/themes/app-theme';
import { AppTheme, AppThemeConfiguration } from '/@/shared/themes/app-theme-types';
import {
    isNeutralFirstDefaultTheme,
    resolveEffectivePrimaryColor,
} from '/@/shared/themes/resolve-primary-color';
import { FontType } from '/@/shared/types/types';
import { buildLocalFontUrl } from '/@/shared/utils/cover-cache-url';

const prefersDarkMedia = () => window.matchMedia('(prefers-color-scheme: dark)');

// Tokens owned by tokens.css for built-in dark/light themes so runtime #theme-variables
// never clobbers the frosted glass canvas.
const TOKEN_OWNED_APP_KEYS = new Set([
    'scrollbar-handle-background',
    'scrollbar-handle-hover-background',
    'scrollbar-track-background',
]);

const TOKEN_OWNED_COLOR_KEYS = new Set([
    'background',
    'background-alternate',
    'border',
    'foreground',
    'foreground-muted',
    'primary-contrast',
    'primary-filled',
    'state-info',
    'surface',
]);

const resolvePrimaryShade = (
    themeProperties: AppThemeConfiguration,
    primaryShade: number,
    useThemePrimaryShade: boolean,
): MantineThemeOverride['primaryShade'] =>
    useThemePrimaryShade
        ? themeProperties.mantineOverride?.primaryShade
        : ({ dark: primaryShade, light: primaryShade } as MantineThemeOverride['primaryShade']);

const useResolvedAppTheme = (overrideTheme?: AppTheme) => {
    const accent = useAccent();
    // Identity changes whenever custom themes reload so getAppTheme picks up registry updates.
    const customThemes = useCustomThemes();
    const [isDarkTheme, setIsDarkTheme] = useState(() => prefersDarkMedia().matches);
    const { followSystemTheme, primaryShade, theme, useThemeAccentColor, useThemePrimaryShade } =
        useThemeSettings();

    useEffect(() => {
        const mq = prefersDarkMedia();
        const listener = (event: MediaQueryListEvent) => setIsDarkTheme(event.matches);
        mq.addListener(listener);
        return () => mq.removeListener(listener);
    }, []);

    const selectedTheme = overrideTheme
        ? normalizeThemeId(overrideTheme)
        : followSystemTheme
          ? isDarkTheme
              ? AppTheme.DEFAULT_DARK
              : AppTheme.DEFAULT_LIGHT
          : normalizeThemeId(theme);

    const appTheme: AppThemeConfiguration = useMemo(() => {
        const themeProperties = getAppTheme(selectedTheme);
        const primaryColor = resolveEffectivePrimaryColor(
            selectedTheme,
            themeProperties,
            accent,
            useThemeAccentColor,
        );
        const effectivePrimaryShade = resolvePrimaryShade(
            themeProperties,
            primaryShade,
            useThemePrimaryShade,
        );

        return {
            ...themeProperties,
            colors: { ...themeProperties.colors, primary: primaryColor },
            mantineOverride: {
                ...themeProperties.mantineOverride,
                ...(effectivePrimaryShade != null && { primaryShade: effectivePrimaryShade }),
            },
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- customThemes invalidates getAppTheme's registry lookup
    }, [
        accent,
        customThemes,
        primaryShade,
        selectedTheme,
        useThemeAccentColor,
        useThemePrimaryShade,
    ]);

    const isNeutralFirst = isNeutralFirstDefaultTheme(selectedTheme, accent, useThemeAccentColor);

    const isBuiltInTheme =
        selectedTheme === AppTheme.DEFAULT_DARK || selectedTheme === AppTheme.DEFAULT_LIGHT;

    const themeVars = useMemo(
        () =>
            Object.entries(appTheme.app ?? {})
                .filter(([key]) => !isBuiltInTheme || !TOKEN_OWNED_APP_KEYS.has(key))
                .map(([key, value]) => [`--theme-${key}`, String(value)]) as [string, string][],
        [appTheme, isBuiltInTheme],
    );

    const colorVars = useMemo(
        () =>
            Object.entries(appTheme.colors ?? {})
                .filter(([key]) => !isBuiltInTheme || !TOKEN_OWNED_COLOR_KEYS.has(key))
                .map(([key, value]) => [
                    `--theme-colors-${key}`,
                    key === 'primary' && isNeutralFirst ? 'var(--lg-theme-accent)' : String(value),
                ]) as [string, string][],
        [appTheme, isBuiltInTheme, isNeutralFirst],
    );

    return {
        accent,
        appTheme,
        colorVars,
        isDarkTheme,
        isNeutralFirst,
        primaryShade,
        selectedTheme,
        themeVars,
        useThemeAccentColor,
        useThemePrimaryShade,
    };
};

export const useAppTheme = (overrideTheme?: AppTheme) => {
    const nativeImageAspect = useNativeAspectRatio();
    const { builtIn, custom, system, type } = useFontSettings();
    const language = useLanguage();
    const textStyleRef = useRef<HTMLStyleElement | null>(null);
    const themeInlineStylesRef = useRef<HTMLStyleElement | null>(null);
    const {
        accent,
        appTheme,
        colorVars,
        isDarkTheme,
        isNeutralFirst,
        primaryShade,
        selectedTheme,
        themeVars,
        useThemeAccentColor,
        useThemePrimaryShade,
    } = useResolvedAppTheme(overrideTheme);

    const applyInlineStylesheets = useCallback((inlineCssStrings: string[] = []) => {
        const cssText = inlineCssStrings.filter(Boolean).join('\n');

        if (!themeInlineStylesRef.current) {
            const styleEl = document.createElement('style');
            styleEl.id = 'theme-inline-styles';
            document.head.appendChild(styleEl);
            themeInlineStylesRef.current = styleEl;
        }

        themeInlineStylesRef.current.textContent = cssText
            ? `@layer user-custom {\n${cssText}\n}`
            : '';
    }, []);

    useEffect(() => {
        const root = document.documentElement;
        root.lang = language || 'en';

        const applyFontFace = (cssText: string) => {
            root.style.setProperty('--theme-content-font-primary', 'dynamic-font');
            root.style.setProperty(
                '--theme-content-font-family',
                buildContentFontFamily('dynamic-font', language),
            );
            if (!textStyleRef.current) {
                textStyleRef.current = document.createElement('style');
                document.body.appendChild(textStyleRef.current);
            }
            textStyleRef.current.textContent = cssText;
        };

        if (type === FontType.SYSTEM && system) {
            applyFontFace(`@font-face { font-family: "dynamic-font"; src: local("${system}"); }`);
        } else if (type === FontType.CUSTOM && custom) {
            const fontUrl = buildLocalFontUrl(custom, getDesktopBridge()?.runtimeInfo);
            applyFontFace(`@font-face { font-family: "dynamic-font"; src: url("${fontUrl}"); }`);
        } else {
            const primary = resolveBuiltInFontPrimary(builtIn);
            root.style.setProperty('--theme-content-font-primary', primary);
            root.style.setProperty(
                '--theme-content-font-family',
                buildContentFontFamily(primary, language),
            );
        }
    }, [builtIn, custom, language, system, type]);

    useEffect(() => {
        const root = document.documentElement;
        root.toggleAttribute('data-custom-accent', !isNeutralFirst);
        if (isNeutralFirst) {
            root.style.removeProperty('--accent-contrast');
            root.style.setProperty('--theme-colors-primary', 'var(--lg-theme-accent)');
            return;
        }

        const primaryColor = resolveEffectivePrimaryColor(
            selectedTheme,
            appTheme,
            accent,
            useThemeAccentColor,
        );
        const effectivePrimaryShade = resolvePrimaryShade(
            appTheme,
            primaryShade,
            useThemePrimaryShade,
        );
        const mode = appTheme.mode ?? (isDarkTheme ? 'dark' : 'light');
        const shadeIndex = Math.min(
            9,
            Math.max(
                0,
                typeof effectivePrimaryShade === 'object'
                    ? (effectivePrimaryShade?.[mode] ?? 6)
                    : (effectivePrimaryShade ?? 6),
            ),
        );
        const primaryScale = generateColors(primaryColor);
        const resolved = primaryScale[shadeIndex];
        root.style.setProperty('--theme-colors-primary', resolved);
        const rgb = parseColorToRgb(resolved);
        if (rgb) {
            const darkInk =
                getContrastRatio(rgb, [0, 0, 0]) > getContrastRatio(rgb, [255, 255, 255]);
            root.style.setProperty('--accent-contrast', darkInk ? '#000' : '#fff');
        }
    }, [
        accent,
        appTheme,
        isDarkTheme,
        isNeutralFirst,
        primaryShade,
        selectedTheme,
        useThemeAccentColor,
        useThemePrimaryShade,
    ]);

    useEffect(() => {
        document.documentElement.style.setProperty(
            '--theme-image-fit',
            nativeImageAspect ? 'contain' : 'cover',
        );
    }, [nativeImageAspect]);

    useEffect(() => {
        applyInlineStylesheets(appTheme.stylesheets ?? []);
    }, [selectedTheme, appTheme.stylesheets, applyInlineStylesheets]);

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', selectedTheme);

        if (themeVars.length === 0 && colorVars.length === 0) return;

        let styleElement = document.getElementById('theme-variables');
        if (!styleElement) {
            styleElement = document.createElement('style');
            styleElement.id = 'theme-variables';
            document.head.appendChild(styleElement);
        }

        const lines = [...themeVars, ...colorVars].map(([key, value]) => `    ${key}: ${value};`);
        styleElement.textContent = `@layer tokens {\n  :root {\n${lines.join('\n')}\n  }\n}`;
    }, [colorVars, selectedTheme, themeVars]);

    const mantineTheme = useMemo(() => createMantineTheme(appTheme), [appTheme]);

    return {
        mode: appTheme.mode || 'dark',
        theme: mantineTheme,
    };
};

export const useSetColorScheme = () => {
    const { setColorScheme } = useMantineColorScheme();

    return { setColorScheme };
};

export const useColorScheme = () => {
    const { colorScheme } = useMantineColorScheme();

    return colorScheme === 'dark' ? 'dark' : 'light';
};

export const useAppThemeColors = () => {
    const { appTheme, themeVars } = useResolvedAppTheme();

    const colorVars = useMemo(
        () =>
            Object.entries(appTheme.colors ?? {}).map(([key, value]) => [
                `--theme-colors-${key}`,
                String(value),
            ]) as [string, string][],
        [appTheme],
    );

    return {
        color: Object.fromEntries(colorVars),
        theme: Object.fromEntries(themeVars),
    };
};

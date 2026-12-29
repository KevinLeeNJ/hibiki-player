import merge from 'lodash/merge';

import { AppThemeConfiguration } from './app-theme-types';
import { AppTheme } from './app-theme-types';

import { defaultTheme } from '/@/shared/themes/default';
import { defaultDark } from '/@/shared/themes/default-dark/default-dark';
import { defaultLight } from '/@/shared/themes/default-light/default-light';

export const appTheme: Record<AppTheme, AppThemeConfiguration> = {
    [AppTheme.DEFAULT_DARK]: defaultDark,
    [AppTheme.DEFAULT_LIGHT]: defaultLight,
};

// Custom themes loaded from disk (see custom-themes-store.ts) are registered
// here at runtime so getAppTheme can resolve `theme` values that aren't part
// of the built-in AppTheme enum. Kept separate from `appTheme` above so the
// built-in theme map stays a plain, statically-known record.
let customThemeRegistry: Record<string, AppThemeConfiguration> = {};

export const setCustomThemeRegistry = (registry: Record<string, AppThemeConfiguration>) => {
    customThemeRegistry = registry;
};

const LEGACY_LIGHT_THEMES = new Set([
    'ayuLight',
    'catppuccinLatte',
    'everforestLight',
    'githubLight',
    'gruvboxLight',
    'highContrastLight',
    'materialLight',
    'rosePineDawn',
    'solarizedLight',
    'vscodeLightPlus',
]);

export const normalizeThemeId = (theme: AppTheme | string): AppTheme | string => {
    if (Object.hasOwn(appTheme, theme) || Object.hasOwn(customThemeRegistry, theme)) {
        return theme;
    }

    return LEGACY_LIGHT_THEMES.has(theme) ? AppTheme.DEFAULT_LIGHT : AppTheme.DEFAULT_DARK;
};

const resolveThemeConfig = (theme: string): AppThemeConfiguration | undefined => {
    const normalized = normalizeThemeId(theme);
    return (
        (appTheme as Record<string, AppThemeConfiguration>)[normalized] ??
        customThemeRegistry[normalized]
    );
};

export const getAppTheme = (theme: AppTheme | string): AppThemeConfiguration => {
    const themeConfig = resolveThemeConfig(theme) ?? appTheme[AppTheme.DEFAULT_DARK];

    return {
        app: merge({}, defaultTheme.app, themeConfig.app),
        colors: merge({}, defaultTheme.colors, themeConfig.colors),
        mantineOverride: merge({}, defaultTheme.mantineOverride, themeConfig.mantineOverride),
        mode: themeConfig.mode,
        stylesheets: themeConfig.stylesheets,
    };
};

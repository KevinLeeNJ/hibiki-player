import { AppThemeConfiguration } from '/@/shared/themes/app-theme-types';

export const defaultDark: AppThemeConfiguration = {
    app: {},
    colors: {
        primary: 'rgb(245, 245, 245)',
    },
    mantineOverride: {
        primaryShade: {
            dark: 1,
        },
    },
    mode: 'dark',
};

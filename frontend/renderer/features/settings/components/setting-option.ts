import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';

import type { SettingOption } from './settings-section';

type Details = Pick<SettingOption, 'indent' | 'isHidden' | 'note'>;

export function settingOptions(t: TFunction) {
    return (key: string, control: ReactNode, details?: Details): SettingOption => ({
        ...details,
        control,
        description: t(key, { context: 'description' }),
        title: t(key),
    });
}

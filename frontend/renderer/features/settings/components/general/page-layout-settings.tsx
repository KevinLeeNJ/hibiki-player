import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    ArtistReleaseTypeSettings,
    ArtistSettings,
} from '/@/renderer/features/settings/components/general/artist-settings';
import { HomeSettings } from '/@/renderer/features/settings/components/general/home-settings';
import { SettingCard } from '/@/renderer/features/settings/components/primitives/setting-card';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';

const LAYOUT_KEYS = [
    'setting.homeConfiguration',
    'setting.artistConfiguration',
    'setting.artistReleaseTypeConfiguration',
] as const;

export const PageLayoutSettings = memo(() => {
    const { t } = useTranslation();
    const { search } = useSettingSearchStore();
    const keyword = search.trim().toLocaleLowerCase();
    const sectionTitle = t('page.setting.pageLayout');

    const matches =
        keyword === '' ||
        sectionTitle.toLocaleLowerCase().includes(keyword) ||
        LAYOUT_KEYS.some(
            (key) =>
                t(key).toLocaleLowerCase().includes(keyword) ||
                t(key, { context: 'description' }).toLocaleLowerCase().includes(keyword),
        );

    if (!matches) {
        return null;
    }

    return (
        <SettingCard title={sectionTitle}>
            <HomeSettings />
            <ArtistSettings />
            <ArtistReleaseTypeSettings />
        </SettingCard>
    );
});

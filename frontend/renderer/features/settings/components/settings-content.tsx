import clsx from 'clsx';
import { memo, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './settings-content.module.css';

import { AdvancedTab } from '/@/renderer/features/settings/components/advanced/advanced-tab';
import { ApplicationSettings } from '/@/renderer/features/settings/components/general/application-settings';
import { ControlSettings } from '/@/renderer/features/settings/components/general/control-settings';
import { ExternalLinksSettings } from '/@/renderer/features/settings/components/general/external-links-settings';
import { LyricSettings } from '/@/renderer/features/settings/components/general/lyric-settings';
import { OnlineSearchSettings } from '/@/renderer/features/settings/components/general/online-search-settings';
import { PageLayoutSettings } from '/@/renderer/features/settings/components/general/page-layout-settings';
import { RegionPresetSettings } from '/@/renderer/features/settings/components/general/region-preset-settings';
import { ScrobbleSettings } from '/@/renderer/features/settings/components/general/scrobble-settings';
import { SidebarSettings } from '/@/renderer/features/settings/components/general/sidebar-settings';
import { StreamingAccountsSettings } from '/@/renderer/features/settings/components/general/streaming-accounts-settings';
import { ThemeSettings } from '/@/renderer/features/settings/components/general/theme-settings';
import { HotkeysTab } from '/@/renderer/features/settings/components/hotkeys/hotkeys-tab';
import { PlaybackTab } from '/@/renderer/features/settings/components/playback/playback-tab';
import { WindowTab } from '/@/renderer/features/settings/components/window/window-tab';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { ComponentErrorBoundary } from '/@/renderer/features/shared/components/component-error-boundary';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { useSettingsStore, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { type AppIconSelection, Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';

export type SettingsCategoryId =
    'advanced' | 'appearance' | 'hotkeys' | 'lyrics' | 'online' | 'playback' | 'region' | 'window';

interface SettingsCategoryDef {
    icon: AppIconSelection;
    id: SettingsCategoryId;
    labelKey: string;
    render: () => ReactNode;
}

const AppearanceCategory = memo(() => (
    <Stack gap="xl">
        <ThemeSettings />
        <ApplicationSettings />
        <PageLayoutSettings />
        <ControlSettings />
        <SidebarSettings />
    </Stack>
));

const OnlineServicesCategory = memo(() => (
    <Stack gap="xl">
        <OnlineSearchSettings />
        <StreamingAccountsSettings />
        <ExternalLinksSettings />
        <ScrobbleSettings />
    </Stack>
));

const CATEGORIES: SettingsCategoryDef[] = [
    {
        icon: 'languages',
        id: 'region',
        labelKey: 'page.setting.category.region',
        render: () => <RegionPresetSettings />,
    },
    {
        icon: 'themeLight',
        id: 'appearance',
        labelKey: 'page.setting.category.appearance',
        render: () => <AppearanceCategory />,
    },
    {
        icon: 'audioLines',
        id: 'playback',
        labelKey: 'page.setting.category.playback',
        render: () => <PlaybackTab />,
    },
    {
        icon: 'microphone',
        id: 'lyrics',
        labelKey: 'page.setting.category.lyrics',
        render: () => <LyricSettings />,
    },
    {
        icon: 'radio',
        id: 'online',
        labelKey: 'page.setting.category.online',
        render: () => <OnlineServicesCategory />,
    },
    {
        icon: 'keyboard',
        id: 'hotkeys',
        labelKey: 'page.setting.category.hotkeys',
        render: () => <HotkeysTab />,
    },
    {
        icon: 'appWindow',
        id: 'window',
        labelKey: 'page.setting.category.window',
        render: () => <WindowTab />,
    },
    {
        icon: 'settings2',
        id: 'advanced',
        labelKey: 'page.setting.category.advanced',
        render: () => <AdvancedTab />,
    },
];

const normalizeCategory = (tab: string): SettingsCategoryId => {
    if (tab === 'general') return 'appearance';
    const valid = CATEGORIES.find((c) => c.id === tab);
    return valid ? valid.id : 'appearance';
};

export const SettingsContent = () => {
    const { t } = useTranslation();
    const currentTab = useSettingsStore((state) => state.tab);
    const { setSettings } = useSettingsStoreActions();
    const { search, setSearch } = useSettingSearchStore();

    const activeCategory = normalizeCategory(currentTab);
    const isSearching = search.trim().length > 0;

    return (
        <LibraryContainer>
            <div className={styles.layout} data-settings-modal="true">
                <nav aria-label={t('common.setting', { count: 2 })} className={styles.sidebar}>
                    {CATEGORIES.map((cat) => {
                        const isActive = !isSearching && activeCategory === cat.id;
                        return (
                            <button
                                aria-current={isActive ? 'page' : undefined}
                                className={clsx(styles.navItem, isActive && styles.navItemActive)}
                                key={cat.id}
                                onClick={() => {
                                    if (isSearching) setSearch('');
                                    setSettings({ tab: cat.id });
                                }}
                                type="button"
                            >
                                <Icon icon={cat.icon} size="md" />
                                <span>{t(cat.labelKey)}</span>
                            </button>
                        );
                    })}
                </nav>
                <div className={styles.content}>
                    <div className={styles.contentInner}>
                        {isSearching ? (
                            CATEGORIES.map((cat) => (
                                <ComponentErrorBoundary key={cat.id}>
                                    <div>{cat.render()}</div>
                                </ComponentErrorBoundary>
                            ))
                        ) : (
                            <ComponentErrorBoundary key={activeCategory}>
                                {CATEGORIES.find((c) => c.id === activeCategory)?.render()}
                            </ComponentErrorBoundary>
                        )}
                    </div>
                </div>
            </div>
        </LibraryContainer>
    );
};

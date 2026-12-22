import { memo } from 'react';

import { ApplicationSettings } from '/@/renderer/features/settings/components/general/application-settings';
import { BilibiliAccountSettings } from '/@/renderer/features/settings/components/general/bilibili-account-settings';
import { ControlSettings } from '/@/renderer/features/settings/components/general/control-settings';
import { ExternalLinksSettings } from '/@/renderer/features/settings/components/general/external-links-settings';
import { LyricSettings } from '/@/renderer/features/settings/components/general/lyric-settings';
import { ScrobbleSettings } from '/@/renderer/features/settings/components/general/scrobble-settings';
import { SidebarSettings } from '/@/renderer/features/settings/components/general/sidebar-settings';
import { ThemeSettings } from '/@/renderer/features/settings/components/general/theme-settings';
import { Stack } from '/@/shared/components/stack/stack';

const sections = [
    { component: ThemeSettings, key: 'theme' },
    { component: ApplicationSettings, key: 'application' },
    { component: ExternalLinksSettings, key: 'externalLinks' },
    { component: ControlSettings, key: 'control' },
    { component: SidebarSettings, key: 'sidebar' },
    { component: ScrobbleSettings, key: 'scrobble' },
    { component: LyricSettings, key: 'lyrics' },
    { component: BilibiliAccountSettings, key: 'bilibiliAccount' },
];

export const GeneralTab = memo(() => {
    return (
        <Stack gap="md">
            {sections.map(({ component: Section, key }) => (
                <Section key={key} />
            ))}
        </Stack>
    );
});

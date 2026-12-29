import { ComponentType, memo, useMemo } from 'react';

import { ExportImportSettings } from '/@/renderer/features/settings/components/advanced/export-import-settings';
import { LoggerSettings } from '/@/renderer/features/settings/components/advanced/logger-settings';
import { NetworkProxySettings } from '/@/renderer/features/settings/components/advanced/network-proxy-settings';
import { PlaceholderPrioritySettings } from '/@/renderer/features/settings/components/advanced/placeholder-priority-settings';
import { StylesSettings } from '/@/renderer/features/settings/components/advanced/styles-settings';
import { ImageResolutionSettings } from '/@/renderer/features/settings/components/general/art-resolution-settings';
import { PathSettings } from '/@/renderer/features/settings/components/general/path-settings';
import { QueryBuilderSettings } from '/@/renderer/features/settings/components/general/query-builder-settings';
import { CacheSettings } from '/@/renderer/features/settings/components/window/cache-settngs';
import { UpdateSettings } from '/@/renderer/features/settings/components/window/update-settings';
import { getServerSettingsCapabilities } from '/@/renderer/features/shared/utils/source-capabilities';
import { useCurrentServer } from '/@/renderer/store';
import { hasFeature } from '/@/shared/api/utils';
import { Stack } from '/@/shared/components/stack/stack';
import { ServerFeature } from '/@/shared/types/features-types';

export const AdvancedTab = memo(() => {
    const server = useCurrentServer();
    const supportsSmartPlaylists = hasFeature(server, ServerFeature.PLAYLISTS_SMART);
    const { showPathReplace } = getServerSettingsCapabilities(server);

    const sections = useMemo(() => {
        const baseSections: Array<{ component: ComponentType; key: string }> = [
            { component: UpdateSettings, key: 'update' },
            { component: ExportImportSettings, key: 'export-import' },
            { component: LoggerSettings, key: 'logger' },
            { component: CacheSettings, key: 'cache' },
            { component: NetworkProxySettings, key: 'network-proxy' },
            { component: StylesSettings, key: 'styles' },
            { component: ImageResolutionSettings, key: 'image-resolution' },
            { component: PlaceholderPrioritySettings, key: 'placeholder-priority' },
        ];

        if (showPathReplace) {
            baseSections.push({ component: PathSettings, key: 'path' });
        }

        if (supportsSmartPlaylists) {
            baseSections.push({ component: QueryBuilderSettings, key: 'query-builder' });
        }

        return baseSections;
    }, [showPathReplace, supportsSmartPlaylists]);

    return (
        <Stack gap="md">
            {sections.map(({ component: Section, key }) => (
                <Section key={key} />
            ))}
        </Stack>
    );
});

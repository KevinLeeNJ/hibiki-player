import { memo } from 'react';

import { HotkeyManagerSettings } from '/@/renderer/features/settings/components/hotkeys/hotkey-manager-settings';
import { MediaSessionSettings } from '/@/renderer/features/settings/components/hotkeys/media-session-settings';
import { WindowHotkeySettings } from '/@/renderer/features/settings/components/hotkeys/window-hotkey-settings';
import { isDesktop } from '/@/renderer/platform/runtime';
import { Stack } from '/@/shared/components/stack/stack';

const sections = [
    { component: WindowHotkeySettings, hidden: !isDesktop(), key: 'window' },
    { component: MediaSessionSettings, key: 'media-session' },
    { component: HotkeyManagerSettings, key: 'hotkey-manager' },
];

export const HotkeysTab = memo(() => {
    return (
        <Stack gap="xl">
            {sections.map(({ component: Section, hidden, key }) =>
                hidden ? null : <Section key={key} />,
            )}
        </Stack>
    );
});

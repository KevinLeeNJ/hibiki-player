import { memo } from 'react';

import { PasswordSettings } from '/@/renderer/features/settings/components/window/password-settings';
import { WindowSettings } from '/@/renderer/features/settings/components/window/window-settings';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Stack } from '/@/shared/components/stack/stack';

const utils = isDesktop() ? (getDesktopBridge()?.utils ?? null) : null;

const sections = [
    { component: WindowSettings, key: 'window' },
    { component: PasswordSettings, hidden: !utils?.isLinux(), key: 'password' },
];

export const WindowTab = memo(() => {
    return (
        <Stack gap="md">
            {sections.map(({ component: Section, hidden, key }) =>
                hidden ? null : <Section key={key} />,
            )}
        </Stack>
    );
});

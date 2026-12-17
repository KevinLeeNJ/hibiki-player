import { useLocation } from 'react-router';

import { isDesktop } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { useSidebarRightExpanded, useSideQueueType, useWindowSettings } from '/@/renderer/store';
import { Platform } from '/@/shared/types/types';

export const useShouldPadTitlebar = () => {
    const location = useLocation();
    const isSidebarExpanded = useSidebarRightExpanded();
    const isQueuePage = location.pathname === AppRoute.NOW_PLAYING;
    const sideQueueType = useSideQueueType();
    const { windowBarStyle } = useWindowSettings();

    const conditions = [
        isDesktop(),
        windowBarStyle === Platform.WEB,
        !(isSidebarExpanded && sideQueueType === 'sideQueue' && !isQueuePage),
    ];

    const shouldPadTitlebar = conditions.every((condition) => condition);

    return shouldPadTitlebar;
};

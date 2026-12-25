import { skipToken, useQuery } from '@tanstack/react-query';

import { getDesktopBridge } from '/@/renderer/platform/runtime';

export function useUserSourceStatus(enabled: boolean) {
    const api = getDesktopBridge()?.hostBridge?.streaming?.userSources;
    return useQuery({
        enabled: enabled && Boolean(api),
        queryFn: api ? () => api.status() : skipToken,
        queryKey: ['userSources', 'status'],
        retry: false,
    });
}

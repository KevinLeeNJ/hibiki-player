import type { DeleteArtistImageArgs, UploadArtistImageArgs } from '/@/shared/types/domain-types';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';

export function useArtistImage() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (args: DeleteArtistImageArgs | UploadArtistImageArgs) => {
            const apiClientProps = { serverId: args.apiClientProps.serverId };
            return 'body' in args
                ? api.controller.uploadArtistImage({ ...args, apiClientProps })
                : api.controller.deleteArtistImage({ ...args, apiClientProps });
        },
        onSuccess: (_data, { apiClientProps: { serverId }, query: { id } }) => {
            if (!serverId) return;
            const keys = queryKeys.albumArtists;
            client.invalidateQueries({ queryKey: keys.list(serverId) });
            if (id) {
                client.invalidateQueries({ queryKey: keys.detail(serverId, { id }) });
                client.invalidateQueries({ queryKey: keys.info(serverId, { id }) });
            }
        },
    });
}

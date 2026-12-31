import type {
    AddToPlaylistArgs,
    RemoveFromPlaylistArgs,
    SetPlaylistSongsArgs,
    UpdatePlaylistArgs,
} from '/@/shared/types/domain-types';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { useCallback } from 'react';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { tracksToAdd } from '/@/renderer/features/playlists/api/playlists-api';
import { useRecentPlaylists } from '/@/renderer/features/playlists/hooks/use-recent-playlists';
import { useCurrentServerId } from '/@/renderer/store';

type PlaylistWrite =
    AddToPlaylistArgs | RemoveFromPlaylistArgs | SetPlaylistSongsArgs | UpdatePlaylistArgs;

function usePlaylistWrite<T extends PlaylistWrite, R>(
    write: (args: T) => Promise<R>,
    afterWrite?: (id: string) => void,
) {
    const client = useQueryClient();
    return useMutation<R, AxiosError, T>({
        mutationFn: (args) =>
            write({ ...args, apiClientProps: { serverId: args.apiClientProps.serverId } }),
        onSuccess: (_, args) => {
            const { serverId } = args.apiClientProps;
            if (!serverId) return;
            const id = 'query' in args ? args.query.id : args.body.id;
            const keys = queryKeys.playlists;
            // ID-only reads use fetchQuery. Drop any pending read from before the write.
            client.removeQueries({ queryKey: keys.songListIds(serverId, id) });
            for (const queryKey of [
                keys.list(serverId),
                keys.detail(serverId, id),
                keys.songList(serverId, id),
            ]) {
                void client.invalidateQueries({ queryKey });
            }
            afterWrite?.(id);
        },
    });
}

export const useAddToPlaylist = () => {
    const { addRecentPlaylist } = useRecentPlaylists(useCurrentServerId());
    return usePlaylistWrite(api.controller.addToPlaylist, addRecentPlaylist);
};
export const useRemoveFromPlaylist = () => usePlaylistWrite(api.controller.removeFromPlaylist);
export const useUpdatePlaylist = () => usePlaylistWrite(api.controller.updatePlaylist);
export const useUpdatePlaylistTracks = () => usePlaylistWrite(api.controller.setPlaylistSongs);

export function usePlaylistTrackWriter(serverId: string) {
    const client = useQueryClient();
    const { mutateAsync } = useAddToPlaylist();
    return useCallback(
        async (id: string, ids: string[], skipDuplicates: boolean) => {
            if (!ids.length) return 0;
            const songId = await tracksToAdd(client, serverId, id, ids, skipDuplicates);
            if (!songId.length) return 0;
            await mutateAsync({ apiClientProps: { serverId }, body: { songId }, query: { id } });
            return songId.length;
        },
        [client, mutateAsync, serverId],
    );
}

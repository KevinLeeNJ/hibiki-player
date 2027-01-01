import { useCallback, useRef } from 'react';

import {
    parseOnlineTrackRef,
    useStreamingPlaylistMutations,
} from '/@/renderer/features/playlists/api/online-playlists';
import { useCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { LibraryItem } from '/@/shared/types/domain-types';

export const useSetFavorite = () => {
    const createFavoriteMutation = useCreateFavorite({});
    const deleteFavoriteMutation = useDeleteFavorite({});
    const { likeTrack } = useStreamingPlaylistMutations();

    const createFavoriteMutationRef = useRef(createFavoriteMutation);
    const deleteFavoriteMutationRef = useRef(deleteFavoriteMutation);
    const likeTrackRef = useRef(likeTrack);
    createFavoriteMutationRef.current = createFavoriteMutation;
    deleteFavoriteMutationRef.current = deleteFavoriteMutation;
    likeTrackRef.current = likeTrack;

    const setFavorite = useCallback(
        (serverId: string, id: string[], itemType: LibraryItem, isFavorite: boolean) => {
            if (serverId.startsWith('online:')) {
                if (itemType !== LibraryItem.SONG && itemType !== LibraryItem.PLAYLIST_SONG) {
                    return;
                }
                for (const rawId of id) {
                    const ref = parseOnlineTrackRef({ _serverId: serverId, id: rawId });
                    if (!ref) continue;
                    likeTrackRef.current.mutate({
                        like: isFavorite,
                        platform: ref.platform,
                        trackId: ref.trackId,
                    });
                }
                return;
            }
            if (isFavorite) {
                createFavoriteMutationRef.current.mutate({
                    apiClientProps: { serverId },
                    query: { id, type: itemType },
                });
            } else {
                deleteFavoriteMutationRef.current.mutate({
                    apiClientProps: { serverId },
                    query: { id, type: itemType },
                });
            }
        },
        [],
    );

    return setFavorite;
};

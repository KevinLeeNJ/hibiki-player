import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    parseOnlineTrackRef,
    useStreamingPlaylistMutations,
} from '/@/renderer/features/playlists/api/online-playlists';
import { useCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import {
    canFavoriteItem,
    SourceEntityLike,
} from '/@/renderer/features/shared/utils/source-capabilities';
import { useCurrentServer, useCurrentServerId, useShowFavorites } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem } from '/@/shared/types/domain-types';

interface SetFavoriteActionProps {
    ids: string[];
    items?: SourceEntityLike[];
    itemType: LibraryItem;
}

export const SetFavoriteAction = ({ ids, items, itemType }: SetFavoriteActionProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const showFavorites = useShowFavorites();

    const createFavoriteMutation = useCreateFavorite({});
    const deleteFavoriteMutation = useDeleteFavorite({});
    const { likeTrack } = useStreamingPlaylistMutations();

    const onlineRefs = useMemo(
        () =>
            itemType === LibraryItem.SONG || itemType === LibraryItem.PLAYLIST_SONG
                ? ids
                      .map((id) => parseOnlineTrackRef({ id }))
                      .filter((r): r is NonNullable<typeof r> => r !== null)
                : [],
        [ids, itemType],
    );
    const isAllOnline = ids.length > 0 && onlineRefs.length === ids.length;

    const canFavorite =
        isAllOnline ||
        (ids.length > 0 &&
            (items?.length
                ? items.every((item) => canFavoriteItem({ item, server }))
                : ids.every((id) => canFavoriteItem({ item: { id }, server }))));

    const handleAddToFavorites = useCallback(() => {
        if (ids.length === 0) return;
        if (isAllOnline) {
            for (const ref of onlineRefs) {
                likeTrack.mutate({ like: true, platform: ref.platform, trackId: ref.trackId });
            }
            return;
        }
        if (!serverId) return;

        createFavoriteMutation.mutate({
            apiClientProps: { serverId },
            query: {
                id: ids,
                type: itemType,
            },
        });
    }, [createFavoriteMutation, ids, isAllOnline, itemType, likeTrack, onlineRefs, serverId]);

    const handleRemoveFromFavorites = useCallback(() => {
        if (ids.length === 0) return;
        if (isAllOnline) {
            for (const ref of onlineRefs) {
                likeTrack.mutate({ like: false, platform: ref.platform, trackId: ref.trackId });
            }
            return;
        }
        if (!serverId) return;

        deleteFavoriteMutation.mutate({
            apiClientProps: { serverId },
            query: {
                id: ids,
                type: itemType,
            },
        });
    }, [deleteFavoriteMutation, ids, isAllOnline, itemType, likeTrack, onlineRefs, serverId]);

    if (!showFavorites || !canFavorite) {
        return null;
    }

    return (
        <ContextMenu.Submenu>
            <ContextMenu.SubmenuTarget>
                <ContextMenu.Item
                    leftIcon="favorite"
                    onSelect={(e) => e.preventDefault()}
                    rightIcon="arrowRightS"
                >
                    {t('common.favorite')}
                </ContextMenu.Item>
            </ContextMenu.SubmenuTarget>
            <ContextMenu.SubmenuContent>
                <ContextMenu.Item leftIcon="favorite" onSelect={handleAddToFavorites}>
                    {t('action.addToFavorites')}
                </ContextMenu.Item>
                <ContextMenu.Item leftIcon="unfavorite" onSelect={handleRemoveFromFavorites}>
                    {t('action.removeFromFavorites')}
                </ContextMenu.Item>
            </ContextMenu.SubmenuContent>
        </ContextMenu.Submenu>
    );
};

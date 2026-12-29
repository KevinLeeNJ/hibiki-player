import { closeAllModals, openModal } from '@mantine/modals';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import {
    parseOnlinePlaylistId,
    useStreamingPlaylistMutations,
} from '/@/renderer/features/playlists/api/online-playlists';
import { useRemoveFromPlaylist } from '/@/renderer/features/playlists/mutations/remove-from-playlist-mutation';
import { useCurrentServerId } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { Song } from '/@/shared/types/domain-types';

interface RemoveFromPlaylistActionProps {
    items: Song[];
}

export const RemoveFromPlaylistAction = ({ items }: RemoveFromPlaylistActionProps) => {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const { playlistId } = useParams() as { playlistId?: string };
    const removeFromPlaylistMutation = useRemoveFromPlaylist();
    const { removeTracks } = useStreamingPlaylistMutations();
    const onlineRef = parseOnlinePlaylistId(playlistId);

    const { ids } = useMemo(() => {
        const ids = items.map((item) => item.playlistItemId).filter((id) => id !== undefined);
        return { ids };
    }, [items]);

    const handleRemoveFromPlaylist = useCallback(async () => {
        if (ids.length === 0 || !playlistId) return;

        try {
            if (onlineRef) {
                await removeTracks.mutateAsync({
                    platform: onlineRef.platform,
                    playlistId: onlineRef.playlistId,
                    trackIds: ids,
                });
            } else if (serverId) {
                await removeFromPlaylistMutation.mutateAsync({
                    apiClientProps: { serverId },
                    query: {
                        id: playlistId,
                        songId: ids,
                    },
                });
            } else {
                return;
            }

            toast.success({
                message: t('action.removeFromPlaylist'),
            });
        } catch (err: any) {
            toast.error({
                message: err.message,
                title: t('error.genericError'),
            });
        }

        closeAllModals();
    }, [ids, onlineRef, playlistId, removeFromPlaylistMutation, removeTracks, serverId, t]);

    const openRemoveFromPlaylistModal = useCallback(() => {
        if (ids.length === 0 || !playlistId) return;

        openModal({
            children: (
                <ConfirmModal onConfirm={handleRemoveFromPlaylist}>
                    <Text>{t('common.areYouSure')}</Text>
                </ConfirmModal>
            ),
            title: t('action.removeFromPlaylist'),
        });
    }, [handleRemoveFromPlaylist, ids, playlistId, t]);

    if (ids.length === 0 || !playlistId) return null;

    return (
        <ContextMenu.Item leftIcon="remove" onSelect={openRemoveFromPlaylistModal}>
            {t('action.removeFromPlaylist')}
        </ContextMenu.Item>
    );
};

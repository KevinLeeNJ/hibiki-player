import { closeAllModals, openModal } from '@mantine/modals';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import {
    parseOnlinePlaylistId,
    useStreamingPlaylistMutations,
} from '/@/renderer/features/playlists/api/online-playlists';
import { useDeletePlaylist } from '/@/renderer/features/playlists/mutations/delete-playlist-mutation';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { Playlist } from '/@/shared/types/domain-types';

interface DeletePlaylistActionProps {
    disabled?: boolean;
    items: Playlist[];
}

export const DeletePlaylistAction = ({ disabled, items }: DeletePlaylistActionProps) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const serverId = useCurrentServerId();
    const deletePlaylistMutation = useDeletePlaylist({});
    const { deletePlaylist: deleteOnlinePlaylist } = useStreamingPlaylistMutations();

    const handleDeletePlaylist = useCallback(async () => {
        if (items.length === 0) return;

        try {
            await Promise.all(
                items.map((playlist) => {
                    const onlineRef = parseOnlinePlaylistId(playlist.id);
                    if (onlineRef) {
                        return deleteOnlinePlaylist.mutateAsync(onlineRef);
                    }
                    if (!serverId) return Promise.resolve();
                    return deletePlaylistMutation.mutateAsync({
                        apiClientProps: { serverId },
                        query: { id: playlist.id },
                    });
                }),
            );

            navigate(AppRoute.PLAYLISTS, { replace: true });
            toast.success({
                message: t('action.deletePlaylist'),
            });
        } catch (err: any) {
            toast.error({
                message: err.message,
                title: t('error.genericError'),
            });
        }

        closeAllModals();
    }, [deleteOnlinePlaylist, deletePlaylistMutation, items, navigate, serverId, t]);

    const openDeletePlaylistModal = useCallback(() => {
        if (items.length === 0) return;

        openModal({
            children: (
                <ConfirmModal onConfirm={handleDeletePlaylist}>
                    <Text>{t('common.areYouSure')}</Text>
                </ConfirmModal>
            ),
            title: t('form.deletePlaylist.title'),
        });
    }, [handleDeletePlaylist, items.length, t]);

    if (items.length === 0) return null;

    return (
        <ContextMenu.Item disabled={disabled} leftIcon="remove" onSelect={openDeletePlaylistModal}>
            {t('action.deletePlaylist')}
        </ContextMenu.Item>
    );
};

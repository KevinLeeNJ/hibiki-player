import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { canRevealInFileManager } from '/@/renderer/features/shared/utils/source-capabilities';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useCurrentServer, usePathReplace } from '/@/renderer/store';
import { resolveSongPath } from '/@/renderer/utils/resolve-song-path';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { toast } from '/@/shared/components/toast/toast';
import { QueueSong, Song } from '/@/shared/types/domain-types';

interface ShowInFileExplorerActionProps {
    items: QueueSong[] | Song[];
}

export const ShowInFileExplorerAction = ({ items }: ShowInFileExplorerActionProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const { pathReplace, pathReplaceWith } = usePathReplace();
    const desktop = isDesktop();
    const utils = desktop ? (getDesktopBridge()?.utils ?? null) : null;

    const onSelect = useCallback(async () => {
        if (!utils) {
            return;
        }

        const firstItem = items[0];
        const resolvedPath = resolveSongPath(firstItem?.path);
        if (!resolvedPath) {
            return;
        }

        try {
            await utils.openItem(resolvedPath);
        } catch (error) {
            toast.error({
                message: (error as Error).message,
                title: t('error.openError'),
            });
        }
    }, [items, t, utils]);

    const firstItem = items[0];
    const canReveal =
        Boolean(utils) &&
        items.length === 1 &&
        canRevealInFileManager({
            isDesktopEnv: desktop,
            item: firstItem,
            path: firstItem?.path,
            pathReplace,
            pathReplaceWith,
            server,
        });

    if (!canReveal) {
        return null;
    }

    return (
        <ContextMenu.Item leftIcon="folder" onSelect={onSelect}>
            {t('page.itemDetail.openFile')}
        </ContextMenu.Item>
    );
};

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '/@/renderer/api';
import {
    canDownloadItem,
    SourceEntityLike,
} from '/@/renderer/features/shared/utils/source-capabilities';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useCurrentServer } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';

interface DownloadActionProps {
    ids: string[];
    items?: SourceEntityLike[];
}

export const DownloadAction = ({ ids, items }: DownloadActionProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();

    const canDownload =
        ids.length > 0 &&
        (items?.length
            ? items.every((item) => canDownloadItem({ item, server }))
            : ids.every((id) => canDownloadItem({ item: { id }, server })));

    const onSelect = useCallback(async () => {
        if (!server) {
            return;
        }
        try {
            const utils = isDesktop() ? (getDesktopBridge()?.utils ?? null) : null;
            for (const id of ids) {
                const downloadUrl = api.controller.getDownloadUrl({
                    apiClientProps: { serverId: server.id },
                    query: { id },
                });

                if (isDesktop()) {
                    utils?.download(downloadUrl);
                } else {
                    window.open(downloadUrl, '_blank');
                }
            }
        } catch (error) {
            console.error('Failed to download items:', error);
        }
    }, [ids, server]);

    if (!canDownload) {
        return null;
    }

    return (
        <ContextMenu.Item disabled={ids.length > 1} leftIcon="download" onSelect={onSelect}>
            {t('page.contextMenu.download')}
        </ContextMenu.Item>
    );
};

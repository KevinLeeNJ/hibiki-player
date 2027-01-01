import { openContextModal } from '@mantine/modals';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    canShareItem,
    SourceEntityLike,
} from '/@/renderer/features/shared/utils/source-capabilities';
import { useCurrentServer } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem } from '/@/shared/types/domain-types';

interface ShareActionProps {
    ids: string[];
    items?: SourceEntityLike[];
    itemType: LibraryItem;
}

export const ShareAction = ({ ids, items, itemType }: ShareActionProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();

    const canShare =
        ids.length > 0 &&
        (items?.length
            ? items.every((item) => canShareItem({ item, server }))
            : ids.every((id) => canShareItem({ item: { id }, server })));

    const resourceType = useMemo(() => {
        switch (itemType) {
            case LibraryItem.ALBUM:
                return 'album';
            case LibraryItem.ALBUM_ARTIST:
                return 'albumArtist';
            case LibraryItem.FOLDER:
                return 'folder';
            case LibraryItem.PLAYLIST:
                return 'playlist';
            case LibraryItem.SONG:
                return 'song';
            default:
                return 'song';
        }
    }, [itemType]);

    const onSelect = useCallback(() => {
        openContextModal({
            innerProps: {
                itemIds: ids,
                resourceType,
            },
            modal: 'shareItem',
            title: t('page.contextMenu.shareItem'),
        });
    }, [ids, resourceType, t]);

    if (!canShare) {
        return null;
    }

    return (
        <ContextMenu.Item leftIcon="share" onSelectAfterClose={onSelect}>
            {t('page.contextMenu.shareItem')}
        </ContextMenu.Item>
    );
};

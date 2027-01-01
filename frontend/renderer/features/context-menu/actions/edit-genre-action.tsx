import { useTranslation } from 'react-i18next';

import { openEditGenreModal } from '/@/renderer/features/genres/components/edit-genre-modal';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';

interface EditGenreActionProps {
    ids: string[];
    serverId?: string;
}

export const EditGenreAction = ({ ids, serverId }: EditGenreActionProps) => {
    const { t } = useTranslation();
    if (!serverId || ids.length === 0) {
        return null;
    }
    const handleClick = () => {
        const title =
            ids.length === 1
                ? t('genreUi.editTitleSingle')
                : t('genreUi.editTitle', { count: ids.length });
        openEditGenreModal(serverId, ids, title);
    };

    return (
        <ContextMenu.Item leftIcon="edit" onSelect={handleClick}>
            {t('action.editGenres')}
        </ContextMenu.Item>
    );
};

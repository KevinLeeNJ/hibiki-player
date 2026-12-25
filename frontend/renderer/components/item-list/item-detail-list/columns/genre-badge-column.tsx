import styles from './genre-badge-column.module.css';
import { ItemDetailListCellProps } from './types';

import {
    GenreBadgeItems,
    useResolvedRowGenres,
} from '/@/renderer/components/item-list/shared/genre-column-shared';
import { Group } from '/@/shared/components/group/group';

export const GenreBadgeColumn = ({ song }: ItemDetailListCellProps) => {
    const { genres } = useResolvedRowGenres({
        rawGenres: song.genres,
        rowItem: song,
    });

    if (!genres.length) {
        return <>&nbsp;</>;
    }

    return (
        <Group className={styles.group} wrap="nowrap">
            <GenreBadgeItems genres={genres} />
        </Group>
    );
};

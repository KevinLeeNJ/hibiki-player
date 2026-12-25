import { ItemDetailListCellProps } from '/@/renderer/components/item-list/item-detail-list/columns/types';
import {
    GenreTextItems,
    useResolvedRowGenres,
} from '/@/renderer/components/item-list/shared/genre-column-shared';

const TEXT_PROPS = { isMuted: true, isNoSelect: true, size: 'sm' as const } as const;

export const GenreColumn = ({ isRowHovered, song }: ItemDetailListCellProps) => {
    const { genres } = useResolvedRowGenres({
        rawGenres: song.genres,
        rowItem: song,
    });

    if (!genres.length) {
        return <>&nbsp;</>;
    }

    return <GenreTextItems enableLinks={isRowHovered} genres={genres} textProps={TEXT_PROPS} />;
};

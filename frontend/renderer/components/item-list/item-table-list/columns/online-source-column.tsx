import type { OnlineSearchRow } from '/@/renderer/features/search/utils/streaming-track-to-song';
import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { useTranslation } from 'react-i18next';

import styles from './online-source-column.module.css';

import {
    ColumnNullFallback,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { type AppIconSelection, Icon } from '/@/shared/components/icon/icon';

const PLATFORM_LABELS: Record<StreamingPlatform, string> = {
    bili: 'setting.onlineSearch.platforms.bili',
    kg: 'setting.onlineSearch.platforms.kg',
    kw: 'setting.onlineSearch.platforms.kw',
    mg: 'setting.onlineSearch.platforms.mg',
    tx: 'setting.onlineSearch.platforms.tx',
    wy: 'setting.onlineSearch.platforms.wy',
};

const PLATFORM_ICONS: Record<StreamingPlatform, AppIconSelection> = {
    bili: 'brandBilibili',
    kg: 'brandKugou',
    kw: 'brandKuwo',
    mg: 'brandMigu',
    tx: 'brandQqMusic',
    wy: 'brandNetease',
};

export const OnlineSourceColumn = (props: ItemTableListInnerColumn) => {
    const { t } = useTranslation();
    const rowItem = (props.getRowItem?.(props.rowIndex) ??
        (props.data as unknown[])[props.rowIndex]) as OnlineSearchRow | undefined;
    const track = rowItem?._onlineTrack;

    if (!track) {
        return <ColumnNullFallback {...props} />;
    }

    return (
        <TableColumnContainer {...props}>
            <div className={styles.sourceCell}>
                <span className={styles.platformChip}>
                    <Icon icon={PLATFORM_ICONS[track.platform]} size={15} />
                    {t(PLATFORM_LABELS[track.platform])}
                </span>
                {track.qualities.map((q) => (
                    <span className={styles.badge} key={q.label}>
                        {q.label}
                    </span>
                ))}
            </div>
        </TableColumnContainer>
    );
};

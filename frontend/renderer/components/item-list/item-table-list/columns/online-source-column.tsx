import type { OnlineSearchRow } from '/@/renderer/features/search/utils/streaming-track-to-song';

import { useTranslation } from 'react-i18next';

import { ONLINE_PLATFORM_ICONS, ONLINE_PLATFORM_LABELS } from './online-source-badge';
import styles from './online-source-column.module.css';

import {
    ColumnNullFallback,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { getOnlinePlatform } from '/@/renderer/features/artists/api/merge-streaming';
import { Icon } from '/@/shared/components/icon/icon';

export const OnlineSourceColumn = (props: ItemTableListInnerColumn) => {
    const { t } = useTranslation();
    const rowItem = (props.getRowItem?.(props.rowIndex) ??
        (props.data as unknown[])[props.rowIndex]) as OnlineSearchRow | undefined;
    const track = rowItem?._onlineTrack;
    const detectedPlatform = track?.platform ?? getOnlinePlatform(rowItem);

    if (!detectedPlatform || detectedPlatform === 'lastfm') {
        return <ColumnNullFallback {...props} />;
    }

    const qualities = track?.qualities ?? [];
    const qualitySummary = qualities.map((q) => q.label).join(' · ');
    const title = [t(ONLINE_PLATFORM_LABELS[detectedPlatform]), qualitySummary]
        .filter(Boolean)
        .join(' — ');
    const primaryQuality = qualities[0];
    const extraCount = Math.max(0, qualities.length - 1);

    return (
        <TableColumnContainer {...props}>
            <div className={styles.sourceCell} title={title}>
                <span className={styles.platformChip}>
                    <Icon icon={ONLINE_PLATFORM_ICONS[detectedPlatform]} size={15} />
                    <span className={styles.platformLabel}>
                        {t(ONLINE_PLATFORM_LABELS[detectedPlatform])}
                    </span>
                </span>
                {primaryQuality && (
                    <span className={styles.badge} key={primaryQuality.label}>
                        {primaryQuality.label}
                    </span>
                )}
                {extraCount > 0 && <span className={styles.badgeMuted}>+{extraCount}</span>}
            </div>
        </TableColumnContainer>
    );
};

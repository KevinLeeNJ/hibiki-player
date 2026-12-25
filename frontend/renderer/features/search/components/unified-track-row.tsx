import type { UnifiedSongRow } from '/@/renderer/features/search/utils/unified-search-merge';

import clsx from 'clsx';
import formatDuration from 'format-duration';
import { type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './unified-search-content.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import {
    ONLINE_PLATFORM_ICONS,
    ONLINE_PLATFORM_LABELS,
} from '/@/renderer/components/item-list/item-table-list/columns/online-source-badge';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { usePlayButtonBehavior } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, type Song } from '/@/shared/types/domain-types';

interface UnifiedTrackRowProps {
    row: UnifiedSongRow;
}

export function UnifiedTrackRow({ row }: UnifiedTrackRowProps) {
    const { t } = useTranslation();
    const { addToQueueByData } = usePlayer();
    const playButtonBehavior = usePlayButtonBehavior();
    const playableSong = row._playableSong;
    const onlineTrack = row._onlineTrack;
    const platform = onlineTrack?.platform;
    const primaryQuality = onlineTrack?.qualities?.[0];

    const handlePlay = (event?: MouseEvent<HTMLElement>) => {
        event?.stopPropagation();
        if (playableSong) {
            addToQueueByData([playableSong], playButtonBehavior);
        }
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handlePlay();
        }
    };

    return (
        <div
            className={clsx(styles.trackRow, !playableSong && styles.trackRowUnplayable)}
            data-testid={
                onlineTrack
                    ? `online-track-${onlineTrack.platform}-${onlineTrack.id}`
                    : `library-track-${row.id}`
            }
            onClick={() => handlePlay()}
            onContextMenu={(event) => {
                if (playableSong) openSongContextMenu(event, playableSong);
            }}
            onKeyDown={handleKeyDown}
            role="button"
            tabIndex={playableSong ? 0 : -1}
        >
            <div className={styles.trackCover}>
                <ItemImage
                    alt={row.name}
                    blurHash={row.blurHash}
                    height={40}
                    id={row.imageId}
                    itemType={LibraryItem.SONG}
                    src={row.imageUrl}
                    thumbHash={row.thumbHash}
                    type="table"
                    width={40}
                />
            </div>

            <div className={styles.trackMain}>
                <div className={styles.trackTitleLine}>
                    <span className={styles.trackTitle}>{row.name}</span>
                    {row.trackSubtitle && (
                        <span className={styles.trackSubtitle}>{row.trackSubtitle}</span>
                    )}
                </div>
                <span className={styles.trackArtist}>{row.artistName}</span>
            </div>

            <span className={styles.trackAlbum}>{row.album}</span>

            <div className={styles.trackSource}>
                {platform ? (
                    <span className={styles.sourcePill} data-online-platform={platform}>
                        <Icon icon={ONLINE_PLATFORM_ICONS[platform]} size={13} />
                        <span>{t(ONLINE_PLATFORM_LABELS[platform])}</span>
                        {primaryQuality && (
                            <span className={styles.qualityTag}>{primaryQuality.label}</span>
                        )}
                    </span>
                ) : (
                    <span className={styles.sourcePill} data-source="library">
                        <Icon icon="library" size={13} />
                        <span>{t('search.sourceLibrary', { defaultValue: 'Library' })}</span>
                    </span>
                )}
            </div>

            <span className={styles.trackDuration}>
                {row.duration > 0 ? formatDuration(row.duration, { leading: false }) : '—'}
            </span>

            <div className={styles.trackActions}>
                {playableSong ? (
                    <>
                        <ActionIcon
                            aria-label={t('setting.onlineSearch.playTrack', {
                                defaultValue: 'Play',
                            })}
                            icon="mediaPlay"
                            onClick={handlePlay}
                            size="sm"
                            variant="subtle"
                        />
                        <ActionIcon
                            aria-label={t('setting.onlineSearch.moreActions', {
                                defaultValue: 'More actions',
                            })}
                            icon="ellipsisVertical"
                            onClick={(event) => openSongContextMenu(event, playableSong)}
                            size="sm"
                            variant="subtle"
                        />
                    </>
                ) : (
                    <>
                        <ActionIcon
                            aria-label={t('linkage.unplayableNeedsUserSource')}
                            disabled
                            icon="mediaPlay"
                            size="sm"
                            tooltip={{ label: t('linkage.unplayableNeedsUserSource') }}
                            variant="subtle"
                        />
                        <span aria-hidden="true" className={styles.actionSlotPlaceholder} />
                    </>
                )}
                {onlineTrack?.webUrl ? (
                    <ActionIcon
                        aria-label={t('action.viewInExternal', {
                            defaultValue: 'Open external link',
                        })}
                        component="a"
                        href={onlineTrack.webUrl}
                        icon="externalLink"
                        onClick={(event) => event.stopPropagation()}
                        rel="noopener noreferrer"
                        size="sm"
                        target="_blank"
                        tooltip={{
                            label: t('action.viewInExternal', {
                                defaultValue: 'Open external link',
                            }),
                        }}
                        variant="subtle"
                    />
                ) : (
                    <span aria-hidden="true" className={styles.actionSlotPlaceholder} />
                )}
            </div>
        </div>
    );
}

function openSongContextMenu(event: MouseEvent<HTMLElement>, song: Song) {
    event.preventDefault();
    event.stopPropagation();
    void ContextMenuController.call({
        cmd: { items: [song], type: LibraryItem.SONG },
        event,
    });
}

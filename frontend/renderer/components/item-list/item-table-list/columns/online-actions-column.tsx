import type { BilibiliPage, StreamingTrack } from '/@/shared/backend/streaming';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { type MouseEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './online-actions-column.module.css';

import {
    ColumnNullFallback,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    bilibiliPageToSong,
    type OnlineSearchRow,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { usePlayerSong } from '/@/renderer/store';
import { formatDurationString } from '/@/renderer/utils';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Popover } from '/@/shared/components/popover/popover';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem, type Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

function BiliPagesPanel({ track }: { track: StreamingTrack }) {
    const { t } = useTranslation();
    const { addToQueueByData } = usePlayer();
    const currentSong = usePlayerSong();
    const { data: pages, isLoading } = useQuery<BilibiliPage[]>({
        queryFn: async () =>
            (await getDesktopBridge()?.hostBridge?.streaming?.biliPages(track.id)) ?? [],
        queryKey: ['streaming', 'biliPages', track.id],
        staleTime: 1000 * 60 * 10,
    });

    if (isLoading) {
        return (
            <div className={styles.pagesPopover}>
                <Spinner />
            </div>
        );
    }

    if (!pages || pages.length === 0) {
        return null;
    }

    const pageSongs = pages.map((page) => ({
        page,
        song: bilibiliPageToSong(track, page),
    }));

    return (
        <div className={styles.pagesPopover} onClick={(event) => event.stopPropagation()}>
            {pages.length > 1 && (
                <div className={styles.pagesHeader}>
                    <Button
                        onClick={() =>
                            addToQueueByData(
                                pageSongs.map((entry) => entry.song),
                                Play.NOW,
                            )
                        }
                        size="compact-xs"
                        variant="subtle"
                    >
                        {t('setting.onlineSearch.playAllParts', {
                            defaultValue: 'Play all parts',
                        })}
                    </Button>
                </div>
            )}
            {pageSongs.map(({ page, song }) => {
                const isActive = currentSong?.id === song.id;
                return (
                    <div
                        className={clsx(styles.pageItem, isActive && styles.rowActive)}
                        key={page.cid}
                        onContextMenu={(event) => openSongMenu(event, song)}
                        onDoubleClick={(event) => {
                            event.stopPropagation();
                            addToQueueByData([song], Play.NOW);
                        }}
                    >
                        <span className={styles.pageTitle}>
                            P{page.page}. {page.part}
                        </span>
                        <div className={styles.pageMeta}>
                            <span>{formatDurationString(page.durationSecs * 1000)}</span>
                            <ActionIcon
                                aria-label={t('setting.onlineSearch.playTrack', {
                                    defaultValue: 'Play',
                                })}
                                icon="mediaPlay"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    addToQueueByData([song], Play.NOW);
                                }}
                                size="xs"
                                tooltip={{
                                    label: t('setting.onlineSearch.playTrack', {
                                        defaultValue: 'Play',
                                    }),
                                }}
                                variant="subtle"
                            />
                            <ActionIcon
                                aria-label={t('setting.onlineSearch.moreActions', {
                                    defaultValue: 'More actions',
                                })}
                                icon="ellipsisVertical"
                                onClick={(event) => openSongMenu(event, song)}
                                size="xs"
                                tooltip={{
                                    label: t('setting.onlineSearch.moreActions', {
                                        defaultValue: 'More actions',
                                    }),
                                }}
                                variant="subtle"
                            />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function openSongMenu(event: MouseEvent<HTMLElement>, song: Song) {
    event.preventDefault();
    event.stopPropagation();
    void ContextMenuController.call({
        cmd: { items: [song], type: LibraryItem.SONG },
        event,
    });
}

export const OnlineActionsColumn = (props: ItemTableListInnerColumn) => {
    const { t } = useTranslation();
    const { addToQueueByData } = usePlayer();
    const [pagesOpened, setPagesOpened] = useState(false);
    const rowItem = (props.getRowItem?.(props.rowIndex) ??
        (props.data as unknown[])[props.rowIndex]) as OnlineSearchRow | undefined;
    const track = rowItem?._onlineTrack;
    const song = rowItem?._playableSong;

    if (!track) {
        return <ColumnNullFallback {...props} />;
    }

    return (
        <TableColumnContainer {...props}>
            <div className={styles.actionsCell}>
                {song && (
                    <>
                        <ActionIcon
                            aria-label={t('setting.onlineSearch.playTrack', {
                                defaultValue: 'Play',
                            })}
                            icon="mediaPlay"
                            onClick={(event) => {
                                event.stopPropagation();
                                addToQueueByData([song], Play.NOW);
                            }}
                            size="sm"
                            tooltip={{
                                label: t('setting.onlineSearch.playTrack', {
                                    defaultValue: 'Play',
                                }),
                            }}
                            variant="subtle"
                        />
                        <ActionIcon
                            aria-label={t('setting.onlineSearch.moreActions', {
                                defaultValue: 'More actions',
                            })}
                            icon="ellipsisVertical"
                            onClick={(event) => openSongMenu(event, song)}
                            size="sm"
                            tooltip={{
                                label: t('setting.onlineSearch.moreActions', {
                                    defaultValue: 'More actions',
                                }),
                            }}
                            variant="subtle"
                        />
                    </>
                )}
                {track.platform === 'bili' && (
                    <Popover
                        onChange={setPagesOpened}
                        opened={pagesOpened}
                        position="bottom-end"
                        width={360}
                        withinPortal
                    >
                        <Popover.Target>
                            <Button
                                onClick={(event) => {
                                    event.stopPropagation();
                                    setPagesOpened((open) => !open);
                                }}
                                onDoubleClick={(event) => event.stopPropagation()}
                                size="compact-xs"
                                variant="subtle"
                            >
                                {t('setting.onlineSearch.expandPages', {
                                    count: track.pageCount ?? 'P',
                                })}
                            </Button>
                        </Popover.Target>
                        <Popover.Dropdown
                            onClick={(event) => event.stopPropagation()}
                            onDoubleClick={(event) => event.stopPropagation()}
                            p="xs"
                        >
                            {pagesOpened && <BiliPagesPanel track={track} />}
                        </Popover.Dropdown>
                    </Popover>
                )}
                {track.webUrl && (
                    <ActionIcon
                        component="a"
                        href={track.webUrl}
                        icon="externalLink"
                        onClick={(event) => event.stopPropagation()}
                        rel="noopener noreferrer"
                        size="sm"
                        target="_blank"
                        tooltip={{ label: t('setting.onlineSearch.openSource') }}
                        variant="subtle"
                    />
                )}
            </div>
        </TableColumnContainer>
    );
};

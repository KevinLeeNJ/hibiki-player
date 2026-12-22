import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { type MouseEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import styles from './online-search-results.module.css';

import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    bilibiliPageToSong,
    isPlayableOnlineTrack,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { usePlayButtonBehavior, usePlayerSong } from '/@/renderer/store';
import { formatDurationString } from '/@/renderer/utils';
import { BilibiliPage, StreamingPlatform, StreamingTrack } from '/@/shared/backend/streaming';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { type AppIconSelection, Icon } from '/@/shared/components/icon/icon';
import { BaseImage } from '/@/shared/components/image/image';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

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

export function OnlineSearchResults() {
    const { t } = useTranslation();
    const [searchParams] = useSearchParams();
    const query = (searchParams.get('query') || '').trim();
    const platform = (searchParams.get('platform') || 'all') as 'all' | StreamingPlatform;
    const musicOnly = searchParams.get('musicOnly') !== '0';
    const [page, setPage] = useState(1);
    const [items, setItems] = useState<StreamingTrack[]>([]);

    useEffect(() => {
        setPage(1);
        setItems([]);
    }, [query, platform, musicOnly]);

    const { data, isFetching } = useQuery({
        enabled: Boolean(query && getDesktopBridge()?.hostBridge?.streaming),
        queryFn: async () =>
            (await getDesktopBridge()?.hostBridge?.streaming?.search({
                limit: 20,
                musicOnly,
                page,
                platform,
                query,
            })) ?? { errors: [], hasMore: false, items: [], page },
        queryKey: ['streaming', 'search', query, platform, musicOnly, page],
        staleTime: 1000 * 60 * 2,
    });

    useEffect(() => {
        if (!data) return;
        setItems((prev) => {
            if (page === 1) return data.items;
            const seen = new Set(prev.map((x) => `${x.platform}:${x.id}`));
            return [...prev, ...data.items.filter((x) => !seen.has(`${x.platform}:${x.id}`))];
        });
    }, [data, page]);

    if (!query) {
        return <div className={styles.emptyState}>{t('setting.onlineSearch.emptyPrompt')}</div>;
    }

    if (isFetching && items.length === 0) {
        return <Spinner container />;
    }

    const failedLabels = (data?.errors ?? []).map((e) => t(PLATFORM_LABELS[e.platform])).join(', ');

    return (
        <div className={styles.container}>
            {failedLabels && (
                <div className={styles.warningBanner}>
                    {t('setting.onlineSearch.partialFailure', { platforms: failedLabels })}
                </div>
            )}
            {items.length === 0 ? (
                <div className={styles.emptyState}>{t('setting.onlineSearch.noResults')}</div>
            ) : (
                <div className={styles.tableContainer} role="table">
                    <div className={styles.tableHeaderRow} role="row">
                        <span className={styles.colIndex} role="columnheader">
                            #
                        </span>
                        <span role="columnheader">
                            {t('table.column.title', { defaultValue: 'Title' })}
                        </span>
                        <span className={styles.colDuration} role="columnheader">
                            <Icon icon="duration" size="sm" />
                        </span>
                        <span role="columnheader">
                            {t('table.column.album', { defaultValue: 'Album' })}
                        </span>
                        <span role="columnheader">
                            {t('setting.onlineSearch.sourceColumn', { defaultValue: 'Source' })}
                        </span>
                        <span className={styles.colYear} role="columnheader">
                            {t('table.column.releaseYear', { defaultValue: 'Year' })}
                        </span>
                        <span role="columnheader" />
                    </div>
                    {items.map((track, idx) => (
                        <OnlineTrackRow
                            index={idx + 1}
                            key={`${track.platform}:${track.id}`}
                            track={track}
                        />
                    ))}
                </div>
            )}
            {data?.hasMore && (
                <Group className={styles.loadMoreRow} justify="center">
                    <Button
                        loading={isFetching}
                        onClick={() => setPage((p) => p + 1)}
                        size="compact-md"
                        variant="default"
                    >
                        {t('setting.onlineSearch.loadMore')}
                    </Button>
                </Group>
            )}
        </div>
    );
}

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
            <div className={styles.pagesList}>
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
        <div className={styles.pagesList}>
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
                        onDoubleClick={() => addToQueueByData([song], Play.NOW)}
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

function OnlineTrackRow({ index, track }: { index: number; track: StreamingTrack }) {
    const { t } = useTranslation();
    const { addToQueueByData } = usePlayer();
    const playButtonBehavior = usePlayButtonBehavior();
    const currentSong = usePlayerSong();
    const [expanded, setExpanded] = useState(false);
    const bridge = getDesktopBridge();
    const playable = isPlayableOnlineTrack(track);
    const song = useMemo(() => (playable ? streamingTrackToSong(track) : null), [playable, track]);
    const isActive = Boolean(song && currentSong?.id === song.id);
    const coverSrc = track.coverUrl
        ? buildLocalCoverCacheUrl(
              track.coverUrl,
              `stream:${track.platform}:${track.id}`,
              bridge?.runtimeInfo,
              'normal',
          )
        : undefined;

    const artistsText = track.artists.join(' · ');

    return (
        <div
            className={clsx(styles.tableRowWrap, isActive && styles.rowActive)}
            data-testid={`online-track-${track.platform}-${track.id}`}
            onContextMenu={(event) => {
                if (song) openSongMenu(event, song);
            }}
            onDoubleClick={() => {
                if (song) addToQueueByData([song], playButtonBehavior);
            }}
            role="row"
        >
            <div className={styles.tableRowGrid}>
                <span className={styles.colIndex} role="cell">
                    {index}
                </span>
                <div className={styles.colTitle} role="cell">
                    <div className={styles.cover}>
                        <BaseImage
                            enableViewport={false}
                            src={coverSrc}
                            unloaderIcon="emptySongImage"
                        />
                    </div>
                    <div className={styles.titleStack}>
                        <div className={styles.titleLine}>
                            <Text fw={500} overflow="hidden" size="sm">
                                {track.title}
                            </Text>
                            {track.trackNumber != null && track.trackNumber > 0 && (
                                <span className={styles.trackNo}>#{track.trackNumber}</span>
                            )}
                        </div>
                        {artistsText && (
                            <Text isMuted overflow="hidden" size="xs">
                                {artistsText}
                            </Text>
                        )}
                    </div>
                </div>
                <span className={styles.colDuration} role="cell">
                    {track.durationMs != null && track.durationMs > 0
                        ? formatDurationString(track.durationMs)
                        : ''}
                </span>
                <span className={styles.colAlbum} role="cell" title={track.album ?? undefined}>
                    {track.album || ''}
                </span>
                <div className={styles.colSource} role="cell">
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
                <span className={styles.colYear} role="cell">
                    {track.year ? String(track.year) : ''}
                </span>
                <div className={styles.colActions} role="cell">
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
                        <Button
                            onClick={() => setExpanded((v) => !v)}
                            size="compact-xs"
                            variant="subtle"
                        >
                            {t('setting.onlineSearch.expandPages', {
                                count: track.pageCount ?? 'P',
                            })}
                        </Button>
                    )}
                    {track.webUrl && (
                        <ActionIcon
                            component="a"
                            href={track.webUrl}
                            icon="externalLink"
                            rel="noopener noreferrer"
                            size="sm"
                            target="_blank"
                            tooltip={{ label: t('setting.onlineSearch.openSource') }}
                            variant="subtle"
                        />
                    )}
                </div>
            </div>
            {expanded && track.platform === 'bili' && <BiliPagesPanel track={track} />}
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

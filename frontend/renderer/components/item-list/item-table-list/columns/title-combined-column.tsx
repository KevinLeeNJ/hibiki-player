import clsx from 'clsx';
import { CSSProperties, useState } from 'react';
import { Link } from 'react-router';

import styles from './title-combined-column.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { getTitlePath } from '/@/renderer/components/item-list/helpers/get-title-path';
import {
    ColumnNullFallback,
    ColumnSkeletonVariable,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { useIsActiveRow } from '/@/renderer/components/item-list/item-table-list/item-table-list-context';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { useEnrichedEntityImage } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { PlayButton } from '/@/renderer/features/shared/components/play-button';
import {
    LONG_PRESS_PLAY_BEHAVIOR,
    PlayTooltip,
} from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonBehavior } from '/@/renderer/store';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { Folder, LibraryItem, QueueSong } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

export const DefaultTitleCombinedColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const row: object | undefined = (rowItem as any)?.id;
    const item = rowItem as any;
    const internalState = (props as any).internalState;
    const playButtonBehavior = usePlayButtonBehavior();
    const [isHovered, setIsHovered] = useState(false);
    const itemKey = String(item?.id ?? item?.name ?? '');
    const [failedState, setFailedState] = useState<{
        enriched: boolean;
        key: string;
        primary: boolean;
    }>({ enriched: false, key: itemKey, primary: false });
    const primaryFailed = failedState.key === itemKey ? failedState.primary : false;
    const enrichedFailed = failedState.key === itemKey ? failedState.enriched : false;
    const resolvedItemType = (item?._itemType ?? props.itemType) as LibraryItem;
    const hasPrimaryImage = Boolean(item?.imageId || item?.imageUrl);
    const { enrichedImageUrl, isExternalFirst, shouldDeferPrimary } = useEnrichedEntityImage({
        artistName:
            item?.albumArtists?.[0]?.name ||
            item?.artists?.[0]?.name ||
            item?.artistName ||
            item?.albumArtistName,
        durationMs:
            resolvedItemType === LibraryItem.SONG
                ? (item as undefined | { duration?: null | number })?.duration
                : undefined,
        hasPrimaryError: primaryFailed,
        hasPrimaryImage,
        itemType: resolvedItemType,
        name: item?.name,
        uploadedImage: Boolean(item?.uploadedImage),
    });
    const useEnriched =
        Boolean(enrichedImageUrl && !enrichedFailed) &&
        (isExternalFirst || !hasPrimaryImage || primaryFailed);
    const deferPrimary = shouldDeferPrimary && !enrichedFailed && !useEnriched;

    const handlePlay = (playType: Play, event: React.MouseEvent<HTMLButtonElement>) => {
        if (!item) {
            return;
        }

        // For SONG items, use double click behavior
        if (
            (props.itemType === LibraryItem.SONG ||
                props.itemType === LibraryItem.PLAYLIST_SONG ||
                item._itemType === LibraryItem.SONG) &&
            props.controls?.onDoubleClick
        ) {
            // Calculate the index based on rowIndex, accounting for header if enabled
            const isHeaderEnabled = !!props.enableHeader;
            const index = isHeaderEnabled ? props.rowIndex - 1 : props.rowIndex;

            props.controls.onDoubleClick({
                event: null,
                index,
                internalState,
                item,
                itemType: props.itemType,
                meta: {
                    playType,
                    singleSongOnly: true,
                },
            });
            return;
        }

        // For other item types, use regular onPlay
        if (!props.controls?.onPlay) {
            return;
        }

        props.controls.onPlay({
            event,
            item,
            itemType: props.itemType,
            playType,
        });
    };

    if (item && 'name' in item && 'imageUrl' in item) {
        const rowHeight = props.getRowHeight(props.rowIndex, props);
        const path = getTitlePath(props.itemType, (rowItem as any).id as string);
        const align = props.columns[props.columnIndex]?.align || 'start';
        const hasAlbumGroupColumn = props.hasAlbumGroupColumn ?? false;

        const item = rowItem as any;
        const titleLinkProps = path
            ? {
                  component: Link,
                  isLink: true,
                  state: { item },
                  to: path,
              }
            : {};

        return (
            <TableColumnContainer
                className={clsx(styles.titleCombined, {
                    [styles.noImage]: hasAlbumGroupColumn,
                })}
                containerStyle={{ '--row-height': `${rowHeight}px` } as CSSProperties}
                {...props}
            >
                {!hasAlbumGroupColumn && (
                    <div
                        className={styles.imageContainer}
                        onMouseEnter={() => setIsHovered(true)}
                        onMouseLeave={() => setIsHovered(false)}
                    >
                        <ItemImage
                            blurHash={item?.blurHash}
                            dominantColor={item?.dominantColor}
                            enableDebounce={true}
                            enableViewport={false}
                            explicitStatus={item?.explicitStatus}
                            id={useEnriched || deferPrimary ? undefined : item?.imageId}
                            isLoading={deferPrimary}
                            itemType={item?._itemType}
                            onError={() => {
                                if (useEnriched) {
                                    setFailedState({
                                        enriched: true,
                                        key: itemKey,
                                        primary: primaryFailed,
                                    });
                                } else if (!primaryFailed && hasPrimaryImage) {
                                    setFailedState({
                                        enriched: enrichedFailed,
                                        key: itemKey,
                                        primary: true,
                                    });
                                }
                            }}
                            src={
                                useEnriched
                                    ? enrichedImageUrl
                                    : deferPrimary
                                      ? undefined
                                      : item?.imageUrl
                            }
                            thumbHash={item?.thumbHash}
                            type="table"
                        />
                        {isHovered && (
                            <div
                                className={clsx(styles.playButtonOverlay, {
                                    [styles.compactPlayButtonOverlay]: props.size === 'compact',
                                })}
                            >
                                <PlayTooltip
                                    disabled={props.itemType === LibraryItem.QUEUE_SONG}
                                    type={playButtonBehavior}
                                >
                                    <PlayButton
                                        fill
                                        onClick={(e) => handlePlay(playButtonBehavior, e)}
                                        onLongPress={(e) =>
                                            handlePlay(
                                                LONG_PRESS_PLAY_BEHAVIOR[playButtonBehavior],
                                                e,
                                            )
                                        }
                                    />
                                </PlayTooltip>
                            </div>
                        )}
                    </div>
                )}
                <div
                    className={clsx(styles.textContainer, {
                        [styles.alignCenter]: align === 'center',
                        [styles.alignLeft]: align === 'start',
                        [styles.alignRight]: align === 'end',
                        [styles.compact]: props.size === 'compact',
                    })}
                >
                    <Text
                        className={clsx(styles.title, {
                            [styles.compact]: props.size === 'compact',
                            [styles.large]: props.size === 'large',
                        })}
                        isNoSelect
                        size="md"
                        truncate
                        {...titleLinkProps}
                    >
                        <ExplicitIndicator explicitStatus={item?.explicitStatus} />
                        {item.name as string}
                    </Text>
                    {'albumArtists' in item && (
                        <div className={styles.artists}>
                            <JoinedArtists
                                artistName={item.albumArtist}
                                artists={item.albumArtists}
                                linkProps={{ fw: 400, isMuted: true }}
                                rootTextProps={{
                                    className: styles.artists,
                                    fw: 400,
                                    isMuted: true,
                                    size: 'sm',
                                }}
                            />
                        </div>
                    )}
                </div>
            </TableColumnContainer>
        );
    }

    if (row === null) {
        return <ColumnNullFallback {...props} />;
    }

    return <ColumnSkeletonVariable {...props} />;
};

export const QueueSongTitleCombinedColumn = (props: ItemTableListInnerColumn) => {
    const rowItem = props.getRowItem?.(props.rowIndex) ?? (props.data as any[])[props.rowIndex];
    const row: object | undefined = rowItem as any;

    const song = rowItem as QueueSong;
    const item = rowItem as any;
    const internalState = (props as any).internalState;
    const playButtonBehavior = usePlayButtonBehavior();
    const [isHovered, setIsHovered] = useState(false);
    const itemKey = String(item?.id ?? item?.name ?? '');
    const [failedState, setFailedState] = useState<{
        enriched: boolean;
        key: string;
        primary: boolean;
    }>({ enriched: false, key: itemKey, primary: false });
    const primaryFailed = failedState.key === itemKey ? failedState.primary : false;
    const enrichedFailed = failedState.key === itemKey ? failedState.enriched : false;
    const resolvedItemType = (item?._itemType ?? props.itemType) as LibraryItem;
    const hasPrimaryImage = Boolean(item?.imageId || item?.imageUrl);
    const { enrichedImageUrl, isExternalFirst, shouldDeferPrimary } = useEnrichedEntityImage({
        artistName:
            item?.albumArtists?.[0]?.name ||
            item?.artists?.[0]?.name ||
            item?.artistName ||
            item?.albumArtistName,
        durationMs:
            resolvedItemType === LibraryItem.SONG
                ? (item as undefined | { duration?: null | number })?.duration
                : undefined,
        hasPrimaryError: primaryFailed,
        hasPrimaryImage,
        itemType: resolvedItemType,
        name: item?.name,
        uploadedImage: Boolean(item?.uploadedImage),
    });
    const useEnriched =
        Boolean(enrichedImageUrl && !enrichedFailed) &&
        (isExternalFirst || !hasPrimaryImage || primaryFailed);
    const deferPrimary = shouldDeferPrimary && !enrichedFailed && !useEnriched;
    const isActive = useIsActiveRow(song?.id, song?._uniqueId);

    const handlePlay = (playType: Play, event: React.MouseEvent<HTMLButtonElement>) => {
        if (!item) {
            return;
        }

        // For SONG items, use double click behavior
        if (
            (props.itemType === LibraryItem.SONG ||
                props.itemType === LibraryItem.PLAYLIST_SONG ||
                item._itemType === LibraryItem.SONG) &&
            props.controls?.onDoubleClick
        ) {
            // Calculate the index based on rowIndex, accounting for header if enabled
            const isHeaderEnabled = !!props.enableHeader;
            const index = isHeaderEnabled ? props.rowIndex - 1 : props.rowIndex;

            props.controls.onDoubleClick({
                event: null,
                index,
                internalState,
                item,
                itemType: props.itemType,
                meta: {
                    playType,
                    singleSongOnly: true,
                },
            });
            return;
        }

        // For other item types, use regular onPlay
        if (!props.controls?.onPlay) {
            return;
        }

        props.controls.onPlay({
            event,
            item,
            itemType: props.itemType,
            playType,
        });
    };

    if (row && 'name' in row && 'imageUrl' in row && 'artists' in row) {
        const rowHeight = props.getRowHeight(props.rowIndex, props);
        const path = getTitlePath(props.itemType, (rowItem as any).id as string);
        const align = props.columns[props.columnIndex]?.align || 'start';
        const hasAlbumGroupColumn = props.hasAlbumGroupColumn ?? false;

        const item = rowItem as any;

        const titleLinkProps = path
            ? {
                  component: Link,
                  isLink: true,
                  state: { item },
                  to: path,
              }
            : {};

        return (
            <TableColumnContainer
                className={clsx(styles.titleCombined, {
                    [styles.noImage]: hasAlbumGroupColumn,
                })}
                containerStyle={{ '--row-height': `${rowHeight}px` } as CSSProperties}
                {...props}
            >
                {!hasAlbumGroupColumn && (
                    <div
                        className={styles.imageContainer}
                        onMouseEnter={() => setIsHovered(true)}
                        onMouseLeave={() => setIsHovered(false)}
                    >
                        <ItemImage
                            blurHash={item?.blurHash}
                            dominantColor={item?.dominantColor}
                            enableViewport={false}
                            explicitStatus={item?.explicitStatus}
                            id={useEnriched || deferPrimary ? undefined : item?.imageId}
                            isLoading={deferPrimary}
                            itemType={item?._itemType}
                            onError={() => {
                                if (useEnriched) {
                                    setFailedState({
                                        enriched: true,
                                        key: itemKey,
                                        primary: primaryFailed,
                                    });
                                } else if (!primaryFailed && hasPrimaryImage) {
                                    setFailedState({
                                        enriched: enrichedFailed,
                                        key: itemKey,
                                        primary: true,
                                    });
                                }
                            }}
                            serverId={item?._serverId}
                            src={
                                useEnriched
                                    ? enrichedImageUrl
                                    : deferPrimary
                                      ? undefined
                                      : item?.imageUrl
                            }
                            thumbHash={item?.thumbHash}
                            type="table"
                        />
                        {isHovered && (
                            <div
                                className={clsx(styles.playButtonOverlay, {
                                    [styles.compactPlayButtonOverlay]: props.size === 'compact',
                                })}
                            >
                                <PlayTooltip
                                    disabled={props.itemType === LibraryItem.QUEUE_SONG}
                                    type={playButtonBehavior}
                                >
                                    <PlayButton
                                        fill
                                        onClick={(e) => handlePlay(playButtonBehavior, e)}
                                        onLongPress={(e) =>
                                            handlePlay(
                                                LONG_PRESS_PLAY_BEHAVIOR[playButtonBehavior],
                                                e,
                                            )
                                        }
                                    />
                                </PlayTooltip>
                            </div>
                        )}
                    </div>
                )}
                <div
                    className={clsx(styles.textContainer, {
                        [styles.active]: isActive,
                        [styles.alignCenter]: align === 'center',
                        [styles.alignLeft]: align === 'start',
                        [styles.alignRight]: align === 'end',
                        [styles.compact]: props.size === 'compact',
                    })}
                >
                    <Text
                        className={clsx({
                            [styles.active]: isActive,
                            [styles.compact]: props.size === 'compact',
                            [styles.large]: props.size === 'large',
                            [styles.title]: true,
                        })}
                        isNoSelect
                        size="md"
                        truncate
                        {...titleLinkProps}
                    >
                        <ExplicitIndicator explicitStatus={song?.explicitStatus} />
                        {row.name as string}
                        {song?.trackSubtitle && props.itemType !== LibraryItem.QUEUE_SONG && (
                            <span
                                className={clsx(styles.trackSubtitle, {
                                    [styles.active]: isActive,
                                })}
                            >
                                {' ('}
                                {song.trackSubtitle}
                                {')'}
                            </span>
                        )}
                    </Text>
                    <div className={styles.artists}>
                        <JoinedArtists
                            artistName={item.artistName}
                            artists={item.artists}
                            linkProps={{ fw: 400, isMuted: true }}
                            rootTextProps={{
                                className: styles.artists,
                                fw: 400,
                                isMuted: true,
                                size: 'sm',
                            }}
                        />
                    </div>
                </div>
            </TableColumnContainer>
        );
    }

    if ((rowItem as unknown as Folder)?._itemType === LibraryItem.FOLDER) {
        const rowHeight = props.getRowHeight(props.rowIndex, props);
        const path = getTitlePath(props.itemType, (rowItem as any).id as string);

        const item = rowItem as any;
        const textStyles = isActive ? { color: 'var(--theme-colors-primary)' } : {};

        const titleLinkProps = path
            ? {
                  component: Link,
                  isLink: true,
                  state: { item },
                  to: path,
              }
            : {};

        const title = (rowItem as unknown as Folder)?.name;

        return (
            <TableColumnContainer
                className={styles.titleCombined}
                containerStyle={{ '--row-height': `${rowHeight}px` } as CSSProperties}
                {...props}
            >
                <Icon className={styles.folderIcon} icon="folder" size="2xl" />
                <Text
                    className={styles.title}
                    isNoSelect
                    size="md"
                    truncate
                    {...titleLinkProps}
                    style={textStyles}
                >
                    {title}
                </Text>
            </TableColumnContainer>
        );
    }

    if (row === null) {
        return <ColumnNullFallback {...props} />;
    }

    return <ColumnSkeletonVariable {...props} />;
};

const TitleCombinedColumnBase = (props: ItemTableListInnerColumn) => {
    const { itemType } = props;

    switch (itemType) {
        case LibraryItem.FOLDER:
        case LibraryItem.PLAYLIST_SONG:
        case LibraryItem.QUEUE_SONG:
        case LibraryItem.SONG:
            return <QueueSongTitleCombinedColumn {...props} />;
        default:
            return <DefaultTitleCombinedColumn {...props} />;
    }
};

export const TitleCombinedColumn = TitleCombinedColumnBase;

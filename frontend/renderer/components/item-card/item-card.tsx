import clsx from 'clsx';
import { AnimatePresence } from 'motion/react';
import {
    CSSProperties,
    Fragment,
    memo,
    ReactNode,
    Ref,
    useCallback,
    useMemo,
    useState,
} from 'react';
import { generatePath, Link, useNavigate } from 'react-router';

import styles from './item-card.module.css';

import i18n from '/@/i18n/i18n';
import { ItemCardControls } from '/@/renderer/components/item-card/item-card-controls';
import { OnlinePlatformBadge } from '/@/renderer/components/item-card/online-platform-badge';
import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { useLibraryCover } from '/@/renderer/components/item-image/use-entity-cover';
import { getDraggedItems } from '/@/renderer/components/item-list/helpers/get-dragged-items';
import { getTitlePath } from '/@/renderer/components/item-list/helpers/get-title-path';
import {
    hasRequiredStateItemProperties,
    ItemListStateActions,
    useItemDraggingState,
    useItemSelectionState,
} from '/@/renderer/components/item-list/helpers/item-list-state';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { getOnlinePlatform } from '/@/renderer/features/artists/api/merge-streaming';
import { useDragDrop } from '/@/renderer/hooks/use-drag-drop';
import { AppRoute } from '/@/renderer/router/routes';
import { useShowFavorites, useShowRatings } from '/@/renderer/store';
import {
    formatDateAbsolute,
    formatDateRelative,
    formatDurationString,
    formatPartialIsoDateUTC,
    formatRating,
} from '/@/renderer/utils/format';
import { SEPARATOR_STRING } from '/@/shared/api/utils';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Separator } from '/@/shared/components/separator/separator';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Text } from '/@/shared/components/text/text';
import { useDoubleClick } from '/@/shared/hooks/use-double-click';
import { useInViewport } from '/@/shared/hooks/use-in-viewport';
import {
    Album,
    AlbumArtist,
    Artist,
    Genre,
    LibraryItem,
    Playlist,
    Song,
} from '/@/shared/types/domain-types';
import { DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';
import { stringToColor } from '/@/shared/utils/string-to-color';

export type DataRow = {
    align?: 'center' | 'end' | 'start';
    format: (
        data: Album | AlbumArtist | Artist | Genre | Playlist | Song,
    ) => null | ReactNode | string;
    id: string;
    isMuted?: boolean;
};

export interface ItemCardProps {
    controls?: ItemControls;
    data: Album | AlbumArtist | Artist | Genre | Playlist | Song | undefined;
    enableDrag?: boolean;
    enableExpansion?: boolean;
    enableMultiSelect?: boolean;
    enableNavigation?: boolean;
    imageAsLink?: boolean;
    imageFetchPriority?: 'auto' | 'high' | 'low';
    internalState?: ItemListStateActions;
    isRound?: boolean;
    itemType: LibraryItem;
    rows?: DataRow[];
    type?: 'compact' | 'default' | 'poster';
    withControls?: boolean;
}

const EMPTY_ROWS: NonNullable<ItemCardProps['rows']> = [];

type ItemCardData = NonNullable<ItemCardProps['data']>;
type Variant = NonNullable<ItemCardProps['type']>;

export const ItemCard = (props: ItemCardProps) => (
    <CardLayout {...props} key={props.type ?? 'poster'} />
);

function useCardDrag({
    data,
    enableDrag,
    enableMultiSelect,
    internalState,
    itemType,
    type,
}: ItemCardProps) {
    const draggable = type !== 'default' && !!data;
    const getItem = () =>
        data ? getDraggedItems(data, internalState, enableMultiSelect !== false) : [];
    const { isDragging, ref } = useDragDrop<HTMLDivElement>({
        drag: {
            getId: () => getItem().map((item) => item.id),
            getItem,
            itemType,
            onDragStart: () => internalState?.setDragging(getItem()),
            onDrop: () => internalState?.setDragging([]),
            operation:
                itemType === LibraryItem.QUEUE_SONG
                    ? [DragOperation.REORDER, DragOperation.ADD]
                    : [DragOperation.ADD],
            target: DragTarget.ALBUM,
        },
        isEnabled: draggable && !!enableDrag,
    });
    const dragging = useItemDraggingState(
        draggable ? internalState : undefined,
        draggable ? data.id : undefined,
    );
    return { isDragging: draggable && (isDragging || dragging), ref: draggable ? ref : undefined };
}

const isInteractiveTarget = (target: EventTarget | null): boolean =>
    target instanceof Element &&
    Boolean(target.closest('button, a, input, select, textarea, [role="button"]'));

function useCardEvents({
    controls,
    data,
    enableNavigation = true,
    internalState,
    itemType,
}: ItemCardProps) {
    const navigate = useNavigate();
    const navigationPath = getItemNavigationPath(data, itemType);
    const onDoubleClick = useCallback(
        (event: React.MouseEvent<HTMLDivElement>) => {
            if (data && internalState)
                controls?.onDoubleClick?.({ event, internalState, item: data, itemType });
        },
        [controls, data, internalState, itemType],
    );
    const onSingleClick = useCallback(
        (event: React.MouseEvent<HTMLDivElement>) => {
            if (!data || !internalState || isInteractiveTarget(event.target)) return;
            controls?.onClick?.({ event, internalState, item: data, itemType });
        },
        [controls, data, internalState, itemType],
    );
    const handleDoubleClick = useDoubleClick({ onDoubleClick, onSingleClick });
    const handleCardClick = useCallback(
        (event: React.MouseEvent<HTMLElement>) => {
            if (internalState) {
                handleDoubleClick(event);
                return;
            }
            if (
                !data ||
                !enableNavigation ||
                !navigationPath ||
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                isInteractiveTarget(event.target)
            ) {
                return;
            }
            navigate(navigationPath, { state: { item: data } });
        },
        [data, enableNavigation, handleDoubleClick, internalState, navigate, navigationPath],
    );
    const handleContextMenu = useCallback(
        (event: React.MouseEvent<HTMLElement>) => {
            if (!controls || !data) return;
            event.preventDefault();
            controls.onMore?.({ event, internalState, item: data, itemType });
        },
        [controls, data, internalState, itemType],
    );
    const handleImageClick = useCallback(
        (event: React.MouseEvent<HTMLElement>) => {
            event.stopPropagation();
            if (event.detail === 2 && navigationPath) event.preventDefault();
            handleCardClick(event);
        },
        [handleCardClick, navigationPath],
    );
    return { handleClick: handleCardClick, handleContextMenu, handleImageClick, navigationPath };
}

const CardLayout = memo(function CardLayout(props: ItemCardProps) {
    const { data, enableNavigation = true, internalState, isRound, type = 'poster' } = props;
    const rows = props.rows ?? EMPTY_ROWS;
    const showRating = useShowRatings();
    const showFavorite = useShowFavorites();
    const rowId = data && internalState ? internalState.extractRowId(data) : undefined;
    const isSelected = useItemSelectionState(internalState, rowId || undefined);
    const { isDragging, ref } = useCardDrag(props);
    const { handleClick, handleContextMenu, handleImageClick, navigationPath } =
        useCardEvents(props);
    const compact = type === 'compact';
    const details = (
        <div className={clsx(styles.detailContainer, compact && styles.compact)}>
            {rows
                .filter((row) => row != null)
                .map((row, index) => (
                    <ItemCardRow data={data} index={index} key={row.id} row={row} type={type} />
                ))}
        </div>
    );
    return (
        <div
            className={clsx(styles.container, type !== 'default' && styles[type], {
                [styles.clickable]: enableNavigation && navigationPath,
                [styles.dragging]: isDragging,
                [styles.selected]: data && isSelected,
            })}
            onClick={data && handleClick}
            onContextMenu={data && handleContextMenu}
            ref={ref}
        >
            {data ? (
                <CardImage
                    controls={props.controls}
                    data={data}
                    enableExpansion={props.enableExpansion}
                    enableNavigation={enableNavigation}
                    handleContextMenu={handleContextMenu}
                    handleImageClick={handleImageClick}
                    imageAsLink={props.imageAsLink}
                    imageFetchPriority={props.imageFetchPriority}
                    internalState={internalState}
                    isRound={isRound}
                    itemType={props.itemType}
                    navigationPath={navigationPath}
                    showFavorite={showFavorite}
                    showRating={showRating}
                    variant={type}
                    withControls={props.withControls}
                >
                    {props.enableMultiSelect &&
                        !props.imageAsLink &&
                        internalState &&
                        rowId &&
                        hasRequiredStateItemProperties(data) && (
                            <input
                                aria-label={i18n.t('common.selectItem', { name: data.name })}
                                checked={isSelected}
                                className={styles.selectionCheckbox}
                                onChange={() => internalState.toggleSelected(data)}
                                onClick={(event) => event.stopPropagation()}
                                onKeyDown={(event) => {
                                    if (event.key === ' ') event.stopPropagation();
                                }}
                                onMouseDown={(event) => event.stopPropagation()}
                                type="checkbox"
                            />
                        )}
                    {compact && details}
                </CardImage>
            ) : (
                <div className={clsx(styles.imageContainer, isRound && styles.isRound)}>
                    <Skeleton
                        className={clsx(
                            styles.image,
                            type === 'poster' && isRound && styles.isRound,
                        )}
                    />
                    {compact && details}
                </div>
            )}
            {!compact && details}
        </div>
    );
});

interface CardImageProps extends Omit<
    ItemCardProps,
    'enableDrag' | 'enableMultiSelect' | 'rows' | 'type'
> {
    children: ReactNode;
    data: ItemCardData;
    handleContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
    handleImageClick: (e: React.MouseEvent<HTMLElement>) => void;
    navigationPath: null | string;
    showFavorite: boolean;
    showRating: boolean;
    variant: Variant;
}

const CardImage = memo(function CardImage({
    children,
    controls,
    data,
    enableExpansion,
    enableNavigation,
    handleContextMenu,
    handleImageClick,
    imageAsLink,
    imageFetchPriority,
    internalState,
    isRound,
    itemType,
    navigationPath,
    showFavorite,
    showRating,
    variant,
    withControls,
}: CardImageProps) {
    const [showControls, setShowControls] = useState(false);
    const [controlsReady, setControlsReady] = useState(false);
    const handleMouseEnter = useCallback(() => {
        setControlsReady(true);
        setShowControls(true);
    }, []);
    const handleMouseLeave = useCallback(() => {
        setShowControls(false);
    }, []);
    const { inViewport, ref: viewportRef } = useInViewport<HTMLElement>();
    const cover = useLibraryCover(
        data,
        itemType,
        inViewport,
        imageFetchPriority === 'auto' ? 'normal' : imageFetchPriority,
    );

    const isFavorite = 'userFavorite' in data && data.userFavorite;
    const userRating = 'userRating' in data ? data.userRating : null;
    const hasRating = showRating && userRating != null && userRating > 0;
    const onlinePlatform = getOnlinePlatform(data);
    const imageContainerContent = (
        <>
            {itemType === LibraryItem.GENRE && typeof data.name === 'string' ? (
                <GenreImagePlaceholder
                    className={clsx(styles.image, styles.genrePlaceholder, {
                        [styles.isRound]: isRound,
                    })}
                    name={data.name}
                />
            ) : (
                <ItemImage
                    blurHash={'blurHash' in data ? data.blurHash : undefined}
                    className={clsx(styles.image, { [styles.isRound]: isRound })}
                    dominantColor={'dominantColor' in data ? data.dominantColor : undefined}
                    enableDebounce={false}
                    enableViewport={variant === 'poster'}
                    explicitStatus={'explicitStatus' in data ? data.explicitStatus : null}
                    fetchPriority={imageFetchPriority}
                    itemType={itemType}
                    {...cover}
                    thumbHash={'thumbHash' in data ? data.thumbHash : undefined}
                    type="itemCard"
                />
            )}
            {onlinePlatform && (
                <OnlinePlatformBadge
                    isRound={isRound}
                    platform={onlinePlatform}
                    variant={variant}
                />
            )}
            {showFavorite && isFavorite && <div className={styles.favoriteBadge} />}
            {hasRating && <div className={styles.ratingBadge}>{userRating}</div>}
            {withControls && controlsReady && (
                <AnimatePresence>
                    {showControls && (
                        <ItemCardControls
                            controls={controls}
                            enableExpansion={enableExpansion}
                            internalState={variant === 'default' ? undefined : internalState}
                            item={data}
                            itemType={itemType}
                            showFavorite={showFavorite}
                            showRating={showRating}
                            type={variant}
                        />
                    )}
                </AnimatePresence>
            )}
            {children}
        </>
    );

    const imageProps = {
        className: clsx(styles.imageContainer, isRound && styles.isRound),
        onClick: handleImageClick,
        onContextMenu: handleContextMenu,
        onMouseEnter: withControls ? handleMouseEnter : undefined,
        onMouseLeave: withControls ? handleMouseLeave : undefined,
    };
    return enableNavigation && navigationPath && (imageAsLink ?? !internalState) ? (
        <Link
            {...imageProps}
            draggable={false}
            onDragStart={(event) => {
                event.preventDefault();
                event.stopPropagation();
            }}
            ref={viewportRef as Ref<HTMLAnchorElement>}
            state={{ item: data }}
            to={navigationPath}
        >
            {imageContainerContent}
        </Link>
    ) : (
        <div {...imageProps} ref={viewportRef as Ref<HTMLDivElement>}>
            {imageContainerContent}
        </div>
    );
});

function formatName(data: ItemCardData) {
    if (!('name' in data) || !data.name) return '';
    const kind = '_itemType' in data ? data._itemType : undefined;
    const path =
        kind && kind !== LibraryItem.ARTIST && data.id ? getTitlePath(kind, data.id) : null;
    const hideExplicit = path && (kind === LibraryItem.GENRE || kind === LibraryItem.PLAYLIST);
    const title = (
        <>
            {!hideExplicit && (
                <ExplicitIndicator
                    explicitStatus={'explicitStatus' in data ? data.explicitStatus : null}
                />
            )}
            {data.name}
        </>
    );
    return path ? (
        <Link state={{ item: data }} to={path}>
            {title}
        </Link>
    ) : (
        title
    );
}

export const getDataRows = (type?: 'compact' | 'default' | 'poster'): DataRow[] => {
    return [
        { format: formatName, id: 'name' },
        {
            format: (data) => {
                if ('albumArtists' in data && Array.isArray(data.albumArtists)) {
                    return (
                        <JoinedArtists
                            artistName={data.albumArtistName}
                            artists={data.albumArtists}
                            linkProps={{ fw: 400, isMuted: true }}
                            rootTextProps={{
                                className: styles.artistsRow,
                                fw: 400,
                                isMuted: type === 'compact' ? false : true,
                                size: 'sm',
                            }}
                        />
                    );
                }
                return '';
            },
            id: 'albumArtists',
            isMuted: true,
        },
        {
            format: (data) => {
                if ('artists' in data && Array.isArray(data.artists)) {
                    return (data as Album | Song).artists.map((artist, index) => (
                        <Fragment key={artist.id || `${artist.name}-${index}`}>
                            {artist.id ? (
                                <Link
                                    state={{ item: artist }}
                                    to={generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                                        albumArtistId: artist.id,
                                    })}
                                >
                                    {artist.name}
                                </Link>
                            ) : (
                                <span>{artist.name}</span>
                            )}
                            {index < (data as Album | Song).artists.length - 1 && <Separator />}
                        </Fragment>
                    ));
                }
                return '';
            },
            id: 'artists',
            isMuted: true,
        },
        {
            format: (data) => {
                if ('duration' in data && data.duration !== null) {
                    return formatDurationString(data.duration);
                }
                return '';
            },
            id: 'duration',
        },
        {
            format: (data) => {
                if ('releaseYear' in data && data.releaseYear != null) {
                    const releaseYear = data.releaseYear;
                    const originalYear =
                        'originalYear' in data && data.originalYear != null && data.originalYear > 0
                            ? data.originalYear
                            : null;

                    if (originalYear !== null && originalYear !== releaseYear) {
                        return `${originalYear}${SEPARATOR_STRING}${releaseYear}`;
                    }

                    return String(releaseYear);
                }
                return '';
            },
            id: 'releaseYear',
        },
        {
            format: (data) => {
                if ('releaseDate' in data && data.releaseDate) {
                    if (
                        'originalDate' in data &&
                        data.originalDate &&
                        data.originalDate !== data.releaseDate
                    ) {
                        return `${formatPartialIsoDateUTC(data.originalDate)}${SEPARATOR_STRING}${formatPartialIsoDateUTC(data.releaseDate)}`;
                    }

                    return `${formatPartialIsoDateUTC(data.releaseDate)}`;
                }
                return '';
            },
            id: 'releaseDate',
        },
        {
            format: (data) => {
                if ('year' in data && data.year) {
                    return String(data.year);
                }
                return '';
            },
            id: 'year',
        },
        {
            format: (data) => {
                if ('date' in data && data.date) {
                    return formatPartialIsoDateUTC(data.date);
                }
                return '';
            },
            id: 'date',
        },
        {
            format: (data) => {
                if ('createdAt' in data && data.createdAt) {
                    return formatDateAbsolute(data.createdAt);
                }
                return '';
            },
            id: 'createdAt',
        },
        {
            format: (data) => {
                if ('lastPlayedAt' in data && data.lastPlayedAt) {
                    return (
                        <Group align="center" gap="xs">
                            <Icon icon="lastPlayed" size="sm" />
                            {formatDateRelative(data.lastPlayedAt)}
                        </Group>
                    );
                }
                return '';
            },
            id: 'lastPlayedAt',
        },
        {
            format: (data) => {
                if ('playCount' in data && data.playCount !== null) {
                    return i18n.t('entity.play', { count: data.playCount });
                }
                return '';
            },
            id: 'playCount',
        },
        {
            format: (data) => {
                if ('genres' in data && Array.isArray(data.genres)) {
                    return (data as Album | AlbumArtist | Song).genres
                        .map((genre) => genre.name)
                        .join(', ');
                }
                return '';
            },
            id: 'genres',
            isMuted: true,
        },
        {
            format: (data) => {
                if ('album' in data && data.album) {
                    const song = data as Song;
                    if ('albumId' in song && song.albumId) {
                        const albumData = {
                            _itemType: LibraryItem.ALBUM,
                            _serverId: song._serverId,
                            id: song.albumId,
                            imageUrl: song.imageUrl,
                            name: song.album,
                        };
                        return (
                            <Link
                                state={{ item: albumData }}
                                to={generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                    albumId: song.albumId,
                                })}
                            >
                                {song.album}
                            </Link>
                        );
                    }
                    return song.album;
                }
                return '';
            },
            id: 'album',
            isMuted: true,
        },
        {
            format: (data) => {
                if ('songCount' in data && data.songCount !== null) {
                    return i18n.t('entity.trackWithCount', { count: data.songCount });
                }
                return '';
            },
            id: 'songCount',
        },
        {
            format: (data) => {
                if ('albumCount' in data && data.albumCount !== null) {
                    return i18n.t('entity.albumWithCount', { count: data.albumCount });
                }
                return '';
            },
            id: 'albumCount',
        },
        {
            format: (data) => {
                if (
                    'userRating' in data &&
                    (data as Album | AlbumArtist | Song).userRating !== null
                ) {
                    return formatRating(data as Album | AlbumArtist | Song);
                }
                return null;
            },
            id: 'rating',
        },
        {
            format: (data) => {
                if ('userFavorite' in data) {
                    return (data as Album | AlbumArtist | Song).userFavorite ? '★' : '';
                }
                return '';
            },
            id: 'userFavorite',
        },
    ];
};

export const getDataRowsCount = () => {
    return getDataRows().length;
};

const GenreImagePlaceholder = ({ className, name }: { className?: string; name: string }) => {
    const { color, isLight } = useMemo(() => stringToColor(name), [name]);
    return (
        <div
            className={className}
            style={
                {
                    '--genre-contrast': isLight ? '#000' : '#fff',
                    '--genre-tint': color,
                } as CSSProperties
            }
        >
            <span className={styles.genrePlaceholderDot} />
            <span className={styles.genrePlaceholderText}>{name}</span>
        </div>
    );
};

const getItemNavigationPath = (
    data: Album | AlbumArtist | Artist | Genre | Playlist | Song | undefined,
    itemType: LibraryItem,
): null | string => {
    if (!data || !('id' in data) || !data.id) {
        return null;
    }

    const effectiveItemType = '_itemType' in data && data._itemType ? data._itemType : itemType;

    return getTitlePath(effectiveItemType, data.id);
};

const ItemCardRow = memo(function ItemCardRow({
    data,
    index,
    row,
    type,
}: {
    data: ItemCardProps['data'];
    index: number;
    row: DataRow;
    type: Variant;
}) {
    const content = useMemo(() => (data ? row.format(data) : '\u00a0'), [data, row]);
    return (
        <Text
            className={clsx(
                styles.row,
                data && styles[`align-${row.align ?? 'start'}`],
                data && styles[type],
                {
                    [styles.artistsRow]:
                        data && (row.id === 'albumArtists' || row.id === 'artists'),
                    [styles.bold]: data && index === 0,
                    [styles.muted]: index > 0 || (data && row.isMuted),
                },
            )}
            size={index > 0 ? 'sm' : 'md'}
        >
            {content}
        </Text>
    );
});

export const MemoizedItemCard = memo(ItemCard);

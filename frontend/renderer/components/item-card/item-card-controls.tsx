import clsx from 'clsx';
import { motion } from 'motion/react';
import { memo, MouseEvent, useMemo } from 'react';

import styles from './item-card-controls.module.css';

import { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { isOnlineEntityId } from '/@/renderer/features/artists/api/merge-streaming';
import { PlayButton } from '/@/renderer/features/shared/components/play-button';
import { PlayTooltip } from '/@/renderer/features/shared/components/play-button-group';
import { useIsMutatingCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useIsMutatingDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { useIsMutatingRating } from '/@/renderer/features/shared/mutations/set-rating-mutation';
import { animationVariants } from '/@/shared/components/animations/animation-variants';
import { AppIcon, Icon, IconProps } from '/@/shared/components/icon/icon';
import { Rating } from '/@/shared/components/rating/rating';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import {
    Album,
    AlbumArtist,
    Artist,
    Genre,
    LibraryItem,
    Playlist,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

interface ItemCardControlsProps {
    controls?: ItemControls;
    enableExpansion?: boolean;
    internalState?: ItemListStateActions;
    item: Album | AlbumArtist | Artist | Genre | Playlist | Song | undefined;
    itemType: LibraryItem;
    showFavorite: boolean;
    showRating: boolean;
    type?: 'compact' | 'default' | 'poster';
}

const zoom = animationVariants.combine(animationVariants.zoomIn, animationVariants.fadeIn);
const slide = animationVariants.combine(animationVariants.slideInUp, animationVariants.fadeIn);

const stopButtonEvent = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
};

type ActionContext = Pick<
    ItemCardControlsProps,
    'controls' | 'internalState' | 'item' | 'itemType'
>;

function cardActions({ controls, internalState, item, itemType }: ActionContext) {
    const context = { internalState, item, itemType };
    const play = (playType: Play) => (event: MouseEvent<HTMLButtonElement>) => {
        stopButtonEvent(event);
        if (!item) return;
        const isSong =
            itemType === LibraryItem.SONG ||
            itemType === LibraryItem.PLAYLIST_SONG ||
            item._itemType === LibraryItem.SONG;
        if (isSong && controls?.onDoubleClick && internalState) {
            const rowId = internalState.extractRowId(item);
            if (rowId)
                return controls.onDoubleClick({
                    ...context,
                    event: null,
                    index: internalState.findItemIndex(rowId),
                    meta: { playType },
                });
        }
        controls?.onPlay?.({ ...context, event, item, playType });
    };
    return {
        expand(event: MouseEvent<HTMLButtonElement>) {
            stopButtonEvent(event);
            controls?.onExpand?.({ ...context, event });
        },
        favorite(event: MouseEvent<HTMLButtonElement>) {
            stopButtonEvent(event);
            if (item)
                controls?.onFavorite?.({
                    ...context,
                    event,
                    favorite: !('userFavorite' in item && item.userFavorite),
                    item,
                });
        },
        more(event: MouseEvent<HTMLButtonElement>) {
            stopButtonEvent(event);
            controls?.onMore?.({ ...context, event });
        },
        playLast: play(Play.LAST),
        playLastShuffle: play(Play.LAST_SHUFFLE),
        playNext: play(Play.NEXT),
        playNextShuffle: play(Play.NEXT_SHUFFLE),
        playNow: play(Play.NOW),
        playShuffle: play(Play.SHUFFLE),
        rate(rating: number) {
            if (item)
                controls?.onRating?.({
                    ...context,
                    event: null,
                    item,
                    rating: 'userRating' in item && rating === item.userRating ? 0 : rating,
                });
        },
    };
}

export const ItemCardControls = ({
    controls,
    enableExpansion,
    internalState,
    item,
    itemType,
    showFavorite,
    showRating,
    type = 'default',
}: ItemCardControlsProps) => {
    const actions = useMemo(
        () => cardActions({ controls, internalState, item, itemType }),
        [controls, item, internalState, itemType],
    );
    const isFavorite = (item as { userFavorite?: boolean })?.userFavorite ?? false;
    const isOnline =
        isOnlineEntityId(item?.id) ||
        Boolean(item && '_serverId' in item && item._serverId?.startsWith('online:'));

    return (
        <motion.div
            animate="show"
            className={styles.container}
            exit="hidden"
            initial="hidden"
            variants={type === 'poster' ? slide : zoom}
        >
            {controls?.onPlay && (
                <Tooltip.Group>
                    <PlayTooltip type={Play.NOW}>
                        <PlayButton
                            classNames={clsx(styles.playButton, styles.primary)}
                            onClick={actions.playNow}
                            onLongPress={actions.playShuffle}
                        />
                    </PlayTooltip>
                    <PlayTooltip type={Play.NEXT}>
                        <PlayButton
                            classNames={clsx(styles.playButton, styles.secondary, styles.left)}
                            icon="mediaPlayNext"
                            onClick={actions.playNext}
                            onLongPress={actions.playNextShuffle}
                        />
                    </PlayTooltip>
                    <PlayTooltip type={Play.LAST}>
                        <PlayButton
                            classNames={clsx(styles.playButton, styles.secondary, styles.right)}
                            icon="mediaPlayLast"
                            onClick={actions.playLast}
                            onLongPress={actions.playLastShuffle}
                        />
                    </PlayTooltip>
                </Tooltip.Group>
            )}
            {controls?.onFavorite && showFavorite && !isOnline && (
                <FavoriteButton isFavorite={isFavorite} onClick={actions.favorite} />
            )}
            {controls?.onRating &&
                showRating &&
                !isOnline &&
                (item?._serverType === ServerType.NAVIDROME ||
                    item?._serverType === ServerType.SUBSONIC ||
                    item?._serverType === ServerType.LOCAL) && (
                    <RatingButton
                        onChange={actions.rate}
                        rating={(item as { userRating: number }).userRating}
                    />
                )}
            {controls?.onMore && (
                <SecondaryButton
                    className={styles.options}
                    icon="ellipsisHorizontal"
                    onClick={actions.more}
                    onDoubleClick={stopButtonEvent}
                />
            )}
            {controls?.onExpand && enableExpansion && (
                <SecondaryButton
                    className={styles.expand}
                    icon="arrowDownS"
                    onClick={actions.expand}
                />
            )}
        </motion.div>
    );
};

const FavoriteButton = memo(
    ({
        isFavorite,
        onClick,
    }: {
        isFavorite: boolean;
        onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
    }) => {
        const isMutatingCreate = useIsMutatingCreateFavorite();
        const isMutatingDelete = useIsMutatingDeleteFavorite();
        const isMutating = isMutatingCreate || isMutatingDelete;

        const favoriteIconProps = useMemo<Partial<IconProps>>(
            () => ({
                color: isFavorite ? ('primary' as const) : ('default' as const),
                fill: isFavorite ? ('primary' as const) : undefined,
            }),
            [isFavorite],
        );

        return (
            <SecondaryButton
                className={styles.favorite}
                disabled={isMutating}
                icon="favorite"
                iconProps={favoriteIconProps}
                onClick={onClick}
            />
        );
    },
    (prev, next) => prev.isFavorite === next.isFavorite,
);

const RatingButton = memo(
    ({ onChange, rating }: { onChange: (rating: number) => void; rating: number }) => {
        const ratingClickHandler = (e: MouseEvent<HTMLElement>) => {
            e.stopPropagation();
            e.preventDefault();
        };

        const ratingMouseDownHandler = (e: React.MouseEvent<HTMLElement>) => {
            e.stopPropagation();
            e.preventDefault();
        };

        const isMutatingRating = useIsMutatingRating();
        return (
            <Rating
                className={styles.rating}
                onChange={onChange}
                onClick={ratingClickHandler}
                onMouseDown={ratingMouseDownHandler}
                readOnly={isMutatingRating}
                size="sm"
                value={rating}
            />
        );
    },
    (prev, next) => prev.rating === next.rating,
);

interface SecondaryButtonProps {
    className?: string;
    disabled?: boolean;
    icon: keyof typeof AppIcon;
    onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
}

const SecondaryButton = memo(
    ({
        className,
        disabled,
        icon,
        iconProps,
        onClick,
        onDoubleClick,
    }: SecondaryButtonProps & {
        iconProps?: Partial<IconProps>;
        onDoubleClick?: (e: MouseEvent<HTMLButtonElement>) => void;
    }) => {
        const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            e.preventDefault();
            onClick?.(e);
        };

        const handleDoubleClick = (e: MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            e.preventDefault();
            onDoubleClick?.(e);
        };

        const handleMouseDown = (e: React.MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            e.preventDefault();
        };

        return (
            <button
                className={clsx(styles.secondaryButton, className)}
                disabled={disabled}
                onClick={handleClick}
                onDoubleClick={handleDoubleClick}
                onMouseDown={handleMouseDown}
            >
                <Icon icon={icon} size="lg" {...iconProps} />
            </button>
        );
    },
);

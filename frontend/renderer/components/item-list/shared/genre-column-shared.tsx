import { Fragment, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import { useTrackClassification } from '/@/renderer/features/recommendation/classification-store';
import { useGenreLabel } from '/@/renderer/hooks/use-genre-label';
import { AppRoute } from '/@/renderer/router/routes';
import { Badge } from '/@/shared/components/badge/badge';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { Genre, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';
import { filterCanonicalGenres } from '/@/shared/utils/canonical-genre';
import { stringToColor } from '/@/shared/utils/string-to-color';

export interface ResolvedGenre extends Genre {
    color: string;
    isLight: boolean;
    isLocked?: boolean;
    path: null | string;
}

const isSongLikeRow = (rowItem: unknown): rowItem is Song =>
    Boolean(
        rowItem &&
        typeof rowItem === 'object' &&
        (!('_itemType' in rowItem) ||
            (rowItem as { _itemType?: LibraryItem })._itemType === LibraryItem.SONG),
    );

export function useResolvedRowGenres({
    canonicalFilter = false,
    rawGenres,
    rowItem,
}: {
    canonicalFilter?: boolean;
    rawGenres: Genre[] | null | undefined;
    rowItem: unknown;
}) {
    const formatGenre = useGenreLabel();
    const song = isSongLikeRow(rowItem) ? rowItem : undefined;
    const serverId = song?._serverId;
    const classification = useTrackClassification(serverId, song?.id);

    // For tracks: 100% classification-driven display (empty cell if unanalyzed; zero raw tag fallback).
    const genres = useMemo<ResolvedGenre[]>(() => {
        let sourceList: Array<{ id: string; isLocked?: boolean; name: string }> = [];
        if (song) {
            if (classification?.primaryGenre) {
                sourceList.push({
                    id: classification.primaryGenre,
                    isLocked: classification.isLocked,
                    name: classification.primaryGenre,
                });
            } else {
                return [];
            }
        } else {
            const list = canonicalFilter ? filterCanonicalGenres(rawGenres) : (rawGenres ?? []);
            sourceList = list.map((g) => ({ id: g.id || g.name, name: g.name }));
        }

        return sourceList.map((genre) => {
            const label = formatGenre(genre.id || genre.name);
            const { color, isLight } = stringToColor(genre.id || genre.name);
            const genreId = genre.id?.trim();
            const path = genreId ? generatePath(AppRoute.LIBRARY_GENRES_DETAIL, { genreId }) : null;
            return {
                _itemType: LibraryItem.GENRE,
                _serverId: serverId ?? '',
                _serverType: song?._serverType ?? ServerType.LOCAL,
                albumCount: null,
                color,
                id: genreId,
                imageId: null,
                imageUrl: null,
                isLight,
                isLocked: genre.isLocked,
                name: label,
                path,
                songCount: null,
            };
        });
    }, [canonicalFilter, classification, formatGenre, rawGenres, serverId, song]);

    return { genres, rawRow: rawGenres };
}

export const GenreBadgeItems = ({
    genres,
    maxGenres = 4,
}: {
    genres: ResolvedGenre[];
    maxGenres?: number;
}) => {
    const { t } = useTranslation();
    return (
        <>
            {genres.slice(0, maxGenres).map((genre, index) => {
                const key = genre.id || `${genre.name}-${index}`;
                const style = {
                    backgroundColor: genre.color,
                    color: genre.isLight ? 'black' : 'white',
                };
                const badge = genre.path ? (
                    <Badge
                        component={Link}
                        key={key}
                        state={{ item: genre }}
                        style={style}
                        to={genre.path}
                    >
                        {genre.name}
                    </Badge>
                ) : (
                    <Badge key={key} style={style}>
                        {genre.name}
                    </Badge>
                );

                return genre.isLocked && index === 0 ? (
                    <Fragment key={key}>
                        {badge}
                        <Tooltip label={t('genreUi.lockedBadge')}>
                            <span style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
                                <Icon color="muted" icon="lock" size="xs" />
                            </span>
                        </Tooltip>
                    </Fragment>
                ) : (
                    badge
                );
            })}
        </>
    );
};

export const GenreTextItems = ({
    enableLinks = true,
    genres,
    textProps,
}: {
    enableLinks?: boolean;
    genres: ResolvedGenre[];
    textProps?: { isMuted?: boolean; isNoSelect?: boolean; size?: 'sm' };
}) => {
    const { t } = useTranslation();
    if (genres.length === 0) {
        return null;
    }
    return (
        <>
            {genres.map((genre, index) => (
                <Fragment key={genre.id || `${genre.name}-${index}`}>
                    {enableLinks && genre.path ? (
                        <Text
                            component={Link}
                            isLink
                            isMuted
                            isNoSelect
                            state={{ item: genre }}
                            to={genre.path}
                            {...textProps}
                        >
                            {genre.name}
                        </Text>
                    ) : (
                        <Text component="span" isMuted isNoSelect {...textProps}>
                            {genre.name}
                        </Text>
                    )}
                    {index < genres.length - 1 && ', '}
                </Fragment>
            ))}
            {genres[0]?.isLocked && (
                <Tooltip label={t('genreUi.lockedBadge')}>
                    <span
                        style={{
                            display: 'inline-flex',
                            marginLeft: '0.25rem',
                            verticalAlign: 'middle',
                        }}
                    >
                        <Icon color="muted" icon="lock" size="xs" />
                    </span>
                </Tooltip>
            )}
        </>
    );
};

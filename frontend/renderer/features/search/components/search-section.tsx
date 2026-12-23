import { useInfiniteQuery } from '@tanstack/react-query';
import { nanoid } from 'nanoid/non-secure';
import { useTranslation } from 'react-i18next';
import { createSearchParams, generatePath, useNavigate } from 'react-router';

import { searchQueries } from '/@/renderer/features/search/api/search-api';
import { CollapsibleCommandGroup } from '/@/renderer/features/search/components/collapsible-command-group';
import { CommandItemSelectable } from '/@/renderer/features/search/components/command-item-selectable';
import { LibraryCommandItem } from '/@/renderer/features/search/components/library-command-item';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { Box } from '/@/shared/components/box/box';
import { Button } from '/@/shared/components/button/button';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem, SearchResponse } from '/@/shared/types/domain-types';

const sections = {
    albums: {
        entity: 'entity.album',
        key: 'albums',
        path: AppRoute.LIBRARY_ALBUMS,
        prefix: 'album',
    },
    artists: {
        entity: 'entity.albumArtist',
        key: 'albumArtists',
        path: AppRoute.LIBRARY_ALBUM_ARTISTS,
        prefix: 'artist',
    },
    tracks: { entity: 'entity.track', key: 'songs', path: AppRoute.LIBRARY_SONGS, prefix: 'song' },
} as const;

type Result = SearchResponse[keyof SearchResponse][number];

interface SearchSectionProps {
    debouncedQuery: string;
    expanded: boolean;
    isHome: boolean;
    onSelectResult: () => void;
    onToggle: () => void;
    query: string;
    section: keyof typeof sections;
}

export function SearchSection(props: SearchSectionProps) {
    const { debouncedQuery, expanded, isHome, onSelectResult, onToggle, query, section } = props;
    const navigate = useNavigate();
    const server = useCurrentServer();
    const { t } = useTranslation();
    const { entity, key, prefix } = sections[section];
    const { data, fetchNextPage, hasNextPage, isFetched, isFetchingNextPage, isLoading } =
        useInfiniteQuery(
            searchQueries.section({
                enabled: isHome && !!query,
                searchTerm: debouncedQuery,
                section: key,
                serverId: server?.id,
            }),
        );
    if (!isHome) return null;
    const items = data?.pages.flatMap<Result>((page) => page[key]) ?? [];
    const count = hasNextPage ? `${items.length}+` : items.length;
    const subtitle = isFetched && query ? <ResultsButton {...props} count={count} /> : undefined;
    return (
        <CollapsibleCommandGroup
            expanded={expanded}
            heading={t(entity, { count: 2 })}
            onToggle={onToggle}
            subtitle={subtitle}
        >
            {isLoading ? (
                <Box p="md">
                    <Spinner container />
                </Box>
            ) : (
                items.map((item) => (
                    <CommandItemSelectable
                        key={item.id}
                        onSelect={() => {
                            navigate(resultPath(item));
                            onSelectResult();
                        }}
                        value={`search-${prefix}-${item.id}`}
                    >
                        {({ isHighlighted }) => (
                            <ResultItem isHighlighted={isHighlighted} item={item} />
                        )}
                    </CommandItemSelectable>
                ))
            )}
            {!isLoading && hasNextPage && (
                <MoreResults
                    fetchNextPage={fetchNextPage}
                    loading={isFetchingNextPage}
                    section={section}
                />
            )}
        </CollapsibleCommandGroup>
    );
}

function MoreResults({
    fetchNextPage,
    loading,
    section,
}: {
    fetchNextPage: () => void;
    loading: boolean;
    section: keyof typeof sections;
}) {
    const { t } = useTranslation();
    const content = loading ? <Spinner /> : <Text size="sm">{t('action.viewMore')}</Text>;
    return (
        <CommandItemSelectable
            disabled={loading}
            onSelect={() => fetchNextPage()}
            value={`search-${sections[section].prefix}s-load-more`}
        >
            {() =>
                section === 'artists' ? (
                    <Text>{content}</Text>
                ) : (
                    <div style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                        {content}
                    </div>
                )
            }
        </CommandItemSelectable>
    );
}

function ResultItem({ isHighlighted, item }: { isHighlighted: boolean; item: Result }) {
    const { t } = useTranslation();
    const common = {
        id: item.id,
        imageId: item.imageId,
        imageUrl: item.imageUrl,
        isHighlighted,
        itemType: item._itemType,
        title: item.name,
    };
    switch (item._itemType) {
        case LibraryItem.ALBUM:
            return (
                <LibraryCommandItem
                    {...common}
                    explicitStatus={item.explicitStatus}
                    subtitle={item.albumArtists.map((artist) => artist.name).join(', ')}
                />
            );
        case LibraryItem.ALBUM_ARTIST:
            return (
                <LibraryCommandItem
                    {...common}
                    disabled={item.albumCount === 0}
                    subtitle={
                        item.albumCount != null
                            ? t('entity.albumWithCount', { count: item.albumCount })
                            : undefined
                    }
                />
            );
        case LibraryItem.SONG:
            return (
                <LibraryCommandItem
                    {...common}
                    explicitStatus={item.explicitStatus}
                    song={item}
                    subtitle={item.artists.map((artist) => artist.name).join(', ')}
                />
            );
    }
}

function resultPath(item: Result) {
    return item._itemType === LibraryItem.ALBUM_ARTIST
        ? generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, { albumArtistId: item.id })
        : generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
              albumId: item._itemType === LibraryItem.SONG ? item.albumId : item.id,
          });
}

function ResultsButton({
    count,
    debouncedQuery,
    onSelectResult,
    query,
    section,
}: SearchSectionProps & { count: number | string }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const handleGoToPage = (event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        navigate(
            {
                pathname: sections[section].path,
                search: createSearchParams({
                    [FILTER_KEYS.SHARED.SEARCH_TERM]: debouncedQuery || query,
                }).toString(),
            },
            { state: { navigationId: nanoid() } },
        );
        onSelectResult();
    };
    return (
        <Button
            onClick={handleGoToPage}
            onKeyDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
            }}
            size="compact-xs"
            variant="filled"
            w="8rem"
        >
            {t('common.numberOfResults', { numberOfResults: count })}
        </Button>
    );
}

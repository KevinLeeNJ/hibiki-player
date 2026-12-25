import { useSuspenseQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useSearchParams } from 'react-router';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import {
    getMusicStreamingPlatforms,
    isSameEntityId,
    parseOnlineArtistId,
} from '/@/renderer/features/artists/api/merge-streaming';
import { onlineStreamingQueries } from '/@/renderer/features/artists/api/online-streaming-queries';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { useLastfmApiKey, useOnlineSearchSettings } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { AlbumArtist, LibraryItem, Song } from '/@/shared/types/domain-types';

interface OnlineArtistRouteHeaderProps {
    badgeCount: number;
    isLoading: boolean;
    playItemType: LibraryItem;
    playSongs: Song[];
    playVariant?: 'filled';
    searchTerm: string;
    setSearchTerm: (value: string) => void;
    title: string;
}

export function OnlineArtistRouteHeader({
    badgeCount,
    isLoading,
    playItemType,
    playSongs,
    playVariant,
    searchTerm,
    setSearchTerm,
    title,
}: OnlineArtistRouteHeaderProps) {
    const { t } = useTranslation();

    return (
        <PageHeader>
            <LibraryHeaderBar ignoreMaxWidth>
                <LibraryHeaderBar.PlayButton
                    itemType={playItemType}
                    songs={playSongs}
                    variant={playVariant}
                />
                <LibraryHeaderBar.Title>{title || '—'}</LibraryHeaderBar.Title>
                <LibraryHeaderBar.Badge isLoading={isLoading}>{badgeCount}</LibraryHeaderBar.Badge>
            </LibraryHeaderBar>
            <Group>
                <TextInput
                    leftSection={<Icon icon="search" />}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={t('common.search')}
                    radius="xl"
                    rightSection={
                        searchTerm ? (
                            <ActionIcon
                                icon="x"
                                onClick={() => setSearchTerm('')}
                                size="sm"
                                variant="transparent"
                            />
                        ) : null
                    }
                    value={searchTerm}
                />
            </Group>
        </PageHeader>
    );
}

export function useOnlineArtistRouteData(routeId: string) {
    const [searchParams] = useSearchParams();
    const location = useLocation();
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearchTerm] = useDebouncedValue(searchTerm, 250);
    const onlineSearch = useOnlineSearchSettings();
    const lastfmApiKey = useLastfmApiKey();
    const platforms = useMemo(
        () => getMusicStreamingPlatforms(onlineSearch.platforms, onlineSearch.enabled),
        [onlineSearch.enabled, onlineSearch.platforms],
    );

    const stateArtist = (location.state as null | { item?: AlbumArtist })?.item;
    const matchedStateArtist = isSameEntityId(stateArtist?.id, routeId) ? stateArtist : undefined;
    const parsed = useMemo(() => parseOnlineArtistId(routeId), [routeId]);
    const nameHint =
        searchParams.get('artistName') || matchedStateArtist?.name || parsed?.name || '';

    const detailQuery = useSuspenseQuery({
        ...onlineStreamingQueries.artistDetail({
            initialArtist: matchedStateArtist,
            lastfmApiKey: lastfmApiKey || undefined,
            nameHint,
            platforms,
            routeId,
        }),
        ...(nameHint
            ? {
                  initialData: {
                      albums: [],
                      artist: {
                          ...(matchedStateArtist ?? ({} as AlbumArtist)),
                          id: routeId,
                          name: nameHint,
                      } as AlbumArtist,
                      platformIds: {},
                      relatedArtists: [],
                      topSongs: [],
                  },
                  initialDataUpdatedAt: 0,
              }
            : {}),
    });

    const resolvedName = detailQuery.data.artist.name || nameHint;

    return {
        debouncedSearchTerm,
        detailQuery,
        parsed,
        platforms,
        resolvedName,
        searchTerm,
        setSearchTerm,
    };
}

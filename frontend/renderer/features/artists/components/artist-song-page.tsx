import { useQuery } from '@tanstack/react-query';
import { ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useParams } from 'react-router';

import { ArtistSongTable } from './artist-song-table';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { ListContext } from '/@/renderer/context/list-context';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import {
    getMusicStreamingPlatforms,
    isOnlineArtistId,
    isSameEntityId,
    parseOnlineArtistId,
} from '/@/renderer/features/artists/api/merge-streaming';
import {
    createFallbackArtistBundle,
    type OnlineArtistDetailBundle,
    onlineStreamingQueries,
} from '/@/renderer/features/artists/api/online-streaming-queries';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { useLastfmApiKey, useOnlineSearchSettings } from '/@/renderer/store';
import { useCurrentServer } from '/@/renderer/store/auth.store';
import { Badge } from '/@/shared/components/badge/badge';
import {
    AlbumArtist,
    AlbumArtistDetailResponse,
    LibraryItem,
    Song,
} from '/@/shared/types/domain-types';

interface ArtistSongPageProps {
    children?: ReactNode;
    id: string;
    name?: null | string;
    songs: Song[];
    title: 'favoriteSongsFrom' | 'topSongsFrom';
}

export function ArtistSongPage({ children, id, name, songs, title }: ArtistSongPageProps) {
    const { t } = useTranslation();
    const value = useMemo(() => ({ id, pageKey: LibraryItem.SONG }), [id]);
    return (
        <AnimatedPage>
            <ListContext.Provider value={value}>
                <PageHeader>
                    <LibraryHeaderBar ignoreMaxWidth>
                        <LibraryHeaderBar.PlayButton itemType={LibraryItem.SONG} songs={songs} />
                        <LibraryHeaderBar.Title order={2}>
                            {t(`page.albumArtistDetail.${title}`, { title: name || 'Unknown' })}
                        </LibraryHeaderBar.Title>
                        <Badge>{songs.length}</Badge>
                    </LibraryHeaderBar>
                </PageHeader>
                <ArtistSongTable songs={songs}>{children}</ArtistSongTable>
            </ListContext.Provider>
        </AnimatedPage>
    );
}

export function useArtistSongPage() {
    const { albumArtistId, artistId } = useParams();
    const id = (artistId || albumArtistId) as string;
    const isOnline = isOnlineArtistId(id);
    const serverId = useCurrentServer()?.id;
    const location = useLocation();
    const stateArtist = (location.state as null | { item?: AlbumArtist })?.item;
    const matchedStateArtist = isSameEntityId(stateArtist?.id, id) ? stateArtist : undefined;
    const parsed = useMemo(() => (isOnline ? parseOnlineArtistId(id) : null), [id, isOnline]);
    const onlineSearch = useOnlineSearchSettings();
    const lastfmApiKey = useLastfmApiKey();
    const platforms = useMemo(
        () => getMusicStreamingPlatforms(onlineSearch.platforms, onlineSearch.enabled),
        [onlineSearch.enabled, onlineSearch.platforms],
    );

    const nameHint = matchedStateArtist?.name || parsed?.name || '';
    const localOptions = artistsQueries.albumArtistDetail({ query: { id }, serverId });
    const onlineOptions = onlineStreamingQueries.artistDetail({
        initialArtist: matchedStateArtist,
        lastfmApiKey: lastfmApiKey || undefined,
        nameHint,
        platforms,
        routeId: id,
    });

    const { data } = useQuery<AlbumArtistDetailResponse | OnlineArtistDetailBundle>(
        (isOnline ? onlineOptions : localOptions) as any,
    );

    if (isOnline) {
        const bundle =
            (data as OnlineArtistDetailBundle | undefined) ??
            createFallbackArtistBundle(id, matchedStateArtist, nameHint);
        return {
            id,
            isOnline: true,
            name: bundle.artist?.name || nameHint,
            onlineTopSongs: bundle.topSongs,
            serverId,
        };
    }

    return {
        id,
        isOnline: false,
        name: (data as AlbumArtistDetailResponse | undefined)?.name,
        onlineTopSongs: undefined as Song[] | undefined,
        serverId,
    };
}

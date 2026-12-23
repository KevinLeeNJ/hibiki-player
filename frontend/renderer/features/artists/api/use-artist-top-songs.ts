import { useQuery } from '@tanstack/react-query';

import { artistsQueries } from './artists-api';

import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useCurrentServer } from '/@/renderer/store/auth.store';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { ServerType, SongListSort, SortOrder } from '/@/shared/types/domain-types';

type Source = 'community' | 'personal';

export function useArtistTopSongs(artistId: string, artist: string) {
    const server = useCurrentServer();
    const serverId = server?.id;
    const [preference, setPreference] = useLocalStorage<Source>({
        defaultValue: 'community',
        key: 'album-artist-top-songs-query-type',
    });
    const enabled = Boolean(serverId && artistId);
    const local = server?.type === ServerType.LOCAL;
    const options = (type: Source) =>
        artistsQueries.topSongs({
            query: { artist, artistId, type },
            serverId,
        });
    const community = useQuery({
        ...options('community'),
        enabled: enabled && !local && (server?.type === ServerType.JELLYFIN || !!artist),
        retry: false,
    });
    const personal = useQuery({ ...options('personal'), enabled, retry: false });
    const hasCommunity = !local && !!community.data?.items.length;
    const hasPersonal = !!personal.data?.items.length;
    const loading = community.isLoading || personal.isLoading;
    const fallback = useArtistTracks(
        serverId,
        artistId,
        enabled && !loading && !hasCommunity && !hasPersonal,
    );
    const source =
        hasCommunity && (!hasPersonal || preference === 'community') ? 'community' : 'personal';
    const selected = source === 'community' ? community : personal;
    const songs = hasCommunity || hasPersonal ? selected.data?.items : fallback.data?.items;

    return {
        canSwitch: hasCommunity && hasPersonal,
        error: fallback.error,
        loading: !songs?.length && (loading || fallback.isLoading),
        setPreference,
        songs: songs ?? [],
        source,
    };
}

function useArtistTracks(serverId: string, artistId: string, enabled: boolean) {
    return useQuery({
        ...songsQueries.list({
            query: {
                artistIds: [artistId],
                limit: 25,
                sortBy: SongListSort.PLAY_COUNT,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled,
        retry: false,
    });
}

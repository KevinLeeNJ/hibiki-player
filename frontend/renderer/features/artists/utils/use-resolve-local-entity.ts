import { useQuery } from '@tanstack/react-query';

import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { normalizeMatchKey } from '/@/renderer/features/artists/api/merge-streaming';
import { useCurrentServerId } from '/@/renderer/store';
import { AlbumArtistListSort, AlbumListSort, SortOrder } from '/@/shared/types/domain-types';

const RESOLVE_STALE_TIME = 1000 * 60 * 5;

export function useExactLocalAlbumId(
    albumName?: null | string,
    artistName?: null | string,
    enabled = true,
): null | string {
    const serverId = useCurrentServerId();
    const trimmedAlbum = (albumName ?? '').trim();
    const albumKey = normalizeMatchKey(trimmedAlbum);
    const artistKey = normalizeMatchKey(artistName);
    const isBareNumeric = /^\d{4,}$/.test(trimmedAlbum);

    const { data } = useQuery({
        ...albumQueries.list({
            query: {
                limit: 20,
                searchTerm: trimmedAlbum,
                sortBy: AlbumListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled:
            enabled &&
            Boolean(serverId && !serverId.startsWith('online:') && albumKey && !isBareNumeric),
        retry: false,
        staleTime: RESOLVE_STALE_TIME,
    });

    if (!albumKey || !data?.items?.length) {
        return null;
    }

    const match = data.items.find((album) => {
        if (normalizeMatchKey(album.name) !== albumKey) {
            return false;
        }
        if (!artistKey) {
            return true;
        }
        const candidates = [
            album.albumArtistName,
            ...(album.albumArtists?.map((a) => a.name) ?? []),
            ...(album.artists?.map((a) => a.name) ?? []),
        ];
        return candidates.some((candidate) => {
            const candidateKey = normalizeMatchKey(candidate);
            return (
                Boolean(candidateKey) &&
                (candidateKey === artistKey ||
                    candidateKey.includes(artistKey) ||
                    artistKey.includes(candidateKey))
            );
        });
    });

    return match?.id ?? null;
}

export function useExactLocalArtistId(artistName?: null | string, enabled = true): null | string {
    const serverId = useCurrentServerId();
    const trimmed = (artistName ?? '').trim();
    const targetKey = normalizeMatchKey(trimmed);

    const { data } = useQuery({
        ...artistsQueries.albumArtistList({
            query: {
                limit: 20,
                searchTerm: trimmed,
                sortBy: AlbumArtistListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: enabled && Boolean(serverId && !serverId.startsWith('online:') && targetKey),
        retry: false,
        staleTime: RESOLVE_STALE_TIME,
    });

    if (!targetKey || !data?.items?.length) {
        return null;
    }

    const match = data.items.find((artist) => normalizeMatchKey(artist.name) === targetKey);
    return match?.id ?? null;
}

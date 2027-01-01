import type { QueryHookArgs } from '/@/renderer/lib/react-query';
import type {
    AlbumDetailQuery,
    LyricGetQuery,
    LyricSearchQuery,
    LyricsQuery,
    PlaylistDetailQuery,
    SongListQuery,
} from '/@/shared/types/domain-types';

import { queryOptions } from '@tanstack/react-query';

import { LyricSource } from '/@/shared/types/domain-types';

function listKeys(group: string) {
    const key = (action: string) => (serverId: string, query?: object, artistId?: string) => {
        const prefix = [serverId, group, action];
        if (group === 'albums' && query && artistId) prefix.push(artistId);
        return pageKey(prefix, query);
    };
    return {
        count: key('count'),
        infiniteList: key('infiniteList'),
        list: key('list'),
        root: (serverId: string) => [serverId, group],
    };
}

function pageKey(prefix: unknown[], query?: object) {
    if (!query) return prefix;
    const { limit, startIndex, ...filter } = query as { limit?: number; startIndex?: number };
    prefix.push(filter);
    if (startIndex !== undefined || limit !== undefined) prefix.push({ limit, startIndex });
    return prefix;
}

const queryKey = (group: string, action: string) => (serverId: string, query?: unknown) =>
    query ? [serverId, group, action, query] : [serverId, group, action];

export const queryKeys = {
    albumArtists: {
        ...listKeys('albumArtists'),
        detail: queryKey('albumArtists', 'detail'),
        favoriteSongs: queryKey('albumArtists', 'favoriteSongs'),
        info: queryKey('albumArtists', 'info'),
        topSongs: queryKey('albumArtists', 'topSongs'),
    },
    albums: {
        ...listKeys('albums'),
        detail: queryKey('albums', 'detail'),
        related: (serverId: string, id: string, query?: AlbumDetailQuery) => {
            if (query) {
                return [serverId, 'albums', id, 'related', query] as const;
            }

            return [serverId, 'albums', id, 'related'] as const;
        },
        serverRoot: (serverId: string) => [serverId, 'albums'],
        songs: (serverId: string, query: SongListQuery) =>
            [serverId, 'albums', 'songs', query] as const,
    },
    artists: {
        ...listKeys('artists'),
    },
    folders: {
        folder: queryKey('folders', 'folder'),
    },
    genres: {
        ...listKeys('genres'),
    },
    musicFolders: {
        list: (serverId: string) => [serverId, 'musicFolders', 'list'] as const,
    },
    player: {
        fetch: (meta?: unknown, serverId?: string) => {
            const prefix = serverId ? [serverId, 'player', 'fetch'] : ['player', 'fetch'];
            if (meta) {
                return [...prefix, meta] as const;
            }

            return prefix as readonly string[];
        },
    },
    playlists: {
        ...listKeys('playlists'),
        detail: (serverId: string, id?: string, query?: PlaylistDetailQuery) => {
            const prefix =
                id || query
                    ? [serverId, 'playlists', id, 'detail']
                    : [serverId, 'playlists', 'detail'];
            return pageKey(prefix, query);
        },
        songList: (serverId: string, id?: string) => {
            if (id) {
                return [serverId, 'playlists', 'songList', id] as const;
            }

            return [serverId, 'playlists', 'songList'] as const;
        },
        songListIds: (serverId: string, id: string) => {
            return [serverId, 'playlists', 'songListIds', id] as const;
        },
    },
    roles: {
        list: (serverId: string) => [serverId, 'roles'] as const,
    },
    search: {
        infiniteList: (
            serverId: string,
            type: 'albumArtists' | 'albums' | 'songs',
            searchTerm: string,
        ) => [serverId, 'search', 'infiniteList', type, searchTerm] as const,
        list: queryKey('search', 'list'),
        root: (serverId: string) => [serverId, 'search'] as const,
    },
    server: {
        root: (serverId: string) => [serverId] as const,
        scanStatus: (serverId: string) => [serverId, 'server', 'scanStatus'] as const,
    },
    songs: {
        ...listKeys('songs'),
        albumRadio: queryKey('songs', 'albumRadio'),
        artistRadio: queryKey('songs', 'artistRadio'),
        detail: queryKey('songs', 'detail'),
        lyrics: (serverId: string, query?: LyricsQuery) => {
            if (query) return [serverId, 'song', 'lyrics', 'select', query] as const;
            return [serverId, 'song', 'lyrics'] as const;
        },
        lyricsByRemoteId: (searchQuery: Partial<LyricGetQuery>) => {
            return ['song', 'lyrics', 'remote', searchQuery] as const;
        },
        lyricsSearch: (query?: LyricSearchQuery, sources?: LyricSource[]) => {
            if (query && sources) return ['lyrics', 'search', query, sources] as const;
            if (query) return ['lyrics', 'search', query] as const;
            return ['lyrics', 'search'] as const;
        },
        randomSongList: queryKey('songs', 'randomSongList'),
        similar: queryKey('song', 'similar'),
    },
    tags: {
        list: (serverId: string, type: string) => [serverId, 'tags', type] as const,
    },
    users: {
        list: queryKey('users', 'list'),
        root: (serverId: string) => [serverId, 'users'] as const,
    },
};

export type Endpoint<Q, R> = (args: {
    apiClientProps: { serverId: string; signal: AbortSignal };
    query: Q;
}) => Promise<R>;

export function endpointOptions<Q, R>(
    { options, query, serverId }: QueryHookArgs<Q>,
    queryKey: readonly unknown[],
    endpoint: Endpoint<Q, R>,
    defaults?: QueryHookArgs<Q>['options'],
) {
    return queryOptions({
        queryFn: ({ signal }) => endpoint({ apiClientProps: { serverId, signal }, query }),
        queryKey,
        ...defaults,
        ...options,
    });
}

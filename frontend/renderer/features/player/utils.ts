import { QueryClient } from '@tanstack/react-query';

import { folderQueries } from '/@/renderer/features/folders/api/folder-api';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { PlayerFilter } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { resolveSongPath } from '/@/renderer/utils/resolve-song-path';
import {
    LibraryItem,
    Song,
    SongListQuery,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

type Source = { queryClient: QueryClient; serverId: string };
const options = { gcTime: 60_000, staleTime: 60_000 };

export interface PlaylistSelection {
    albumId?: string[];
    artistId?: string[];
    folderId?: string[];
    genreId?: string[];
    playlistId?: string[];
    songId?: string[];
}

export async function fetchSongsByItemType(
    source: Source,
    itemType: LibraryItem,
    id: string[],
): Promise<Song[]> {
    const { queryClient, serverId } = source;
    const songs: Song[] = [];
    switch (itemType) {
        case LibraryItem.ALBUM:
            return (await getAlbumSongsById({ ...source, id })).items;
        case LibraryItem.ALBUM_ARTIST:
            return (
                await readSongs(source, { albumArtistIds: id, sortBy: SongListSort.ALBUM_ARTIST })
            ).items;
        case LibraryItem.ARTIST:
            return (await readSongs(source, { artistIds: id })).items;
        case LibraryItem.FOLDER:
            for (const folder of id) await collectFolder(source, folder, songs);
            break;
        case LibraryItem.GENRE:
            for (const genre of id) {
                const page = await readSongs(source, {
                    genreIds: [genre],
                    sortBy: SongListSort.GENRE,
                });
                for (const song of page.items) songs.push(song);
            }
            break;
        case LibraryItem.PLAYLIST: {
            const pages = await Promise.all(
                id.map((key) =>
                    queryClient.fetchQuery(
                        playlistsQueries.songList({ options, query: { id: key }, serverId }),
                    ),
                ),
            );
            return pages.flatMap((page) => page.items);
        }
    }
    return songs;
}

export function getAlbumSongsById(args: Source & { id: string[]; query?: Partial<SongListQuery> }) {
    return readSongs(args, { albumIds: args.id, ...args.query });
}

export async function playlistTrackIds(
    source: Source,
    selection: PlaylistSelection,
    artistType: LibraryItem.ALBUM_ARTIST | LibraryItem.ARTIST = LibraryItem.ARTIST,
) {
    const ids: string[] = [];
    const groups = [
        [LibraryItem.ALBUM, selection.albumId],
        [artistType, selection.artistId],
        [LibraryItem.GENRE, selection.genreId],
        [LibraryItem.FOLDER, selection.folderId],
        [LibraryItem.PLAYLIST, selection.playlistId],
    ] as const;
    for (const [type, items] of groups) {
        for (const id of items ?? []) {
            const songs = await fetchSongsByItemType(source, type, [id]);
            for (const song of songs) ids.push(song.id);
        }
    }
    return ids.concat(selection.songId ?? []);
}

async function collectFolder(
    { queryClient, serverId }: Source,
    id: string,
    songs: Song[],
): Promise<void> {
    const folder = await queryClient.fetchQuery({
        ...folderQueries.folder({
            query: { id, sortBy: SongListSort.ID, sortOrder: SortOrder.ASC },
            serverId,
        }),
        gcTime: 0,
        staleTime: 0,
    });
    for (const song of folder.children?.songs ?? []) songs.push(song);
    for (const child of folder.children?.folders ?? [])
        await collectFolder({ queryClient, serverId }, child.id, songs);
}

function readSongs({ queryClient, serverId }: Source, filters: Partial<SongListQuery>) {
    const query = {
        sortBy: SongListSort.ALBUM,
        sortOrder: SortOrder.ASC,
        startIndex: 0,
        ...filters,
    };
    return queryClient.fetchQuery(songsQueries.list({ options, query, serverId }, query.imageSize));
}

const getSongFieldValue = (song: Song, field: string): boolean | null | number | string => {
    switch (field) {
        case 'albumArtist':
            return song.albumArtists[0]?.name || '';
        case 'artist':
            return song.artistName || song.artists[0]?.name || '';
        case 'duration':
            return song.duration;
        case 'favorite':
            return song.userFavorite;
        case 'genre':
            return song.genres[0]?.name || '';
        case 'name':
            return song.name;
        case 'note':
            return song.comment || '';
        case 'path':
            return resolveSongPath(song.path) || '';
        case 'playCount':
            return song.playCount;
        case 'rating':
            return song.userRating || 0;
        case 'releaseYear':
            return song.releaseYear || 0;
        case 'year':
            return song.year || 0;
        default:
            return null;
    }
};

const matchesFilter = (song: Song, filter: PlayerFilter): boolean => {
    const songValue = getSongFieldValue(song, filter.field);
    const filterValue = filter.value;

    // Handle null/undefined values
    if (songValue === null || songValue === undefined) {
        return false;
    }

    switch (filter.operator) {
        case 'contains':
            return String(songValue).toLowerCase().includes(String(filterValue).toLowerCase());
        case 'endsWith':
            return String(songValue).toLowerCase().endsWith(String(filterValue).toLowerCase());
        case 'is':
            return String(songValue).toLowerCase() === String(filterValue).toLowerCase();
        case 'isNot':
            return String(songValue).toLowerCase() !== String(filterValue).toLowerCase();
        case 'lt':
            return Number(songValue) < Number(filterValue);
        case 'notContains':
            return !String(songValue).toLowerCase().includes(String(filterValue).toLowerCase());
        case 'regex': {
            try {
                const regex = new RegExp(String(filterValue), 'i');
                return regex.test(String(songValue));
            } catch {
                // Invalid regex pattern, don't match
                return false;
            }
        }
        case 'gt':
            return Number(songValue) > Number(filterValue);
        case 'startsWith':
            return String(songValue).toLowerCase().startsWith(String(filterValue).toLowerCase());
        default:
            return true;
    }
};

export const filterSongsByPlayerFilters = (songs: Song[], filters: PlayerFilter[]): Song[] => {
    // Filter out invalid filters (missing field, operator, or value)
    const validFilters = filters.filter(
        (filter) =>
            Boolean(filter.isEnabled) &&
            filter.field &&
            filter.operator &&
            filter.value !== undefined &&
            filter.value !== null &&
            filter.value !== '',
    );

    // If no valid filters, return all songs
    if (validFilters.length === 0) {
        return songs;
    }

    // Track filtered songs and their matching conditions
    const filteredSongs: Array<{ filter: PlayerFilter; song: Song }> = [];

    // Filter OUT songs that match any of the filters (exclude matching songs)
    const filtered = songs.filter((song) => {
        const matchingFilter = validFilters.find((filter) => matchesFilter(song, filter));
        if (matchingFilter) {
            filteredSongs.push({ filter: matchingFilter, song });
            return false;
        }
        return true;
    });

    if (filteredSongs.length > 0) {
        logger.info('Player filters applied', {
            filteredCount: filteredSongs.length,
            filteredSongs: filteredSongs.map(({ filter, song }) => ({
                artist: song.artistName,
                condition: {
                    field: filter.field,
                    operator: filter.operator,
                    value: filter.value,
                },
                songId: song.id,
                songName: song.name,
            })),
            originalCount: songs.length,
            remainingCount: filtered.length,
        });
    }

    return filtered;
};

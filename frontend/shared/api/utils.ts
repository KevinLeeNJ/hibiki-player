import { AxiosHeaders } from 'axios';
import orderBy from 'lodash/orderBy';
import shuffle from 'lodash/shuffle';
import semverCoerce from 'semver/functions/coerce';
import semverGte from 'semver/functions/gte';
import { z } from 'zod';

import { isDesktopRuntime } from '/@/shared/desktop-bridge';
import {
    Album,
    AlbumArtist,
    AlbumArtistListSort,
    AlbumListSort,
    ArtistListSort,
    LibraryItem,
    ServerListItem,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

// Since ts-rest client returns a strict response type, we need to add the headers to the body object
export const resultWithHeaders = <ItemType extends z.ZodTypeAny>(itemSchema: ItemType) => {
    return z.object({
        data: itemSchema,
        headers: z.instanceof(AxiosHeaders),
    });
};

export const hasFeature = (server: null | ServerListItem, feature: ServerFeature): boolean => {
    if (!server || !server.features) {
        return false;
    }

    return (server.features[feature]?.length || 0) > 0;
};

export const hasFeatureWithVersion = (
    server: null | ServerListItem,
    feature: ServerFeature,
    version: number,
): boolean => {
    if (!server || !server.features) {
        return false;
    }

    return (server.features[feature] ?? []).includes(version);
};

export type VersionInfo = ReadonlyArray<
    [string, Partial<Record<ServerFeature, readonly number[]>>]
>;

/**
 * Returns the available server features given the version string.
 * @param versionInfo a list, in DECREASING VERSION order, of the features supported by the server.
 *  The first version match will automatically consider the rest matched.
 * @example
 * ```
 * // The CORRECT way to order
 * const VERSION_INFO: VersionInfo = [
 *   ['0.49.3', { [ServerFeature.SHARING_ALBUM_SONG]: [1] }],
 *   ['0.48.0', { [ServerFeature.PLAYLISTS_SMART]: [1] }],
 * ];
 * // INCORRECT way to order
 * const VERSION_INFO: VersionInfo = [
 *   ['0.48.0', { [ServerFeature.PLAYLISTS_SMART]: [1] }],
 *   ['0.49.3', { [ServerFeature.SHARING_ALBUM_SONG]: [1] }],
 * ];
 *  ```
 * @param version the version string (SemVer)
 * @returns a Record containing the matched features (if any) and their versions
 */
export const getFeatures = (
    versionInfo: VersionInfo,
    version: string,
): Partial<Record<ServerFeature, number[]>> => {
    const cleanVersion = semverCoerce(version);
    const features: Partial<Record<ServerFeature, number[]>> = {};
    let matched = cleanVersion === null;

    for (const [version, supportedFeatures] of versionInfo) {
        if (!matched) {
            matched = semverGte(cleanVersion!, version);
        }

        if (matched) {
            for (const [feature, feat] of Object.entries(supportedFeatures)) {
                if (feature in features) {
                    features[feature].push(...feat);
                } else {
                    features[feature] = [...feat];
                }
            }
        }
    }

    return features;
};

export const getClientType = (): string => {
    if (isDesktopRuntime()) {
        return 'Desktop Client';
    }
    const agent = navigator.userAgent;
    switch (true) {
        case agent.toLowerCase().indexOf('edge') > -1:
            return 'Microsoft Edge';
        case agent.toLowerCase().indexOf('edg/') > -1:
            return 'Edge Chromium'; // Match also / to avoid matching for the older Edge
        case agent.toLowerCase().indexOf('opr') > -1:
            return 'Opera';
        case agent.toLowerCase().indexOf('chrome') > -1:
            return 'Chrome';
        case agent.toLowerCase().indexOf('trident') > -1:
            return 'Internet Explorer';
        case agent.toLowerCase().indexOf('firefox') > -1:
            return 'Firefox';
        case agent.toLowerCase().indexOf('safari') > -1:
            return 'Safari';
        default:
            return 'PC';
    }
};

export const SEPARATOR_STRING = ' • ';

const byName = (item: { name: string }) => item.name.toLowerCase();
const bySortName = (item: Album | Song) => item.sortName ?? item.name;
const byAlbum = (song: Song) => song.album?.toLowerCase();
const byAddedDay = ({ createdAt }: Song) => {
    if (createdAt == null) return null;
    const date = new Date(createdAt);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

const trackOrder = ['discNumber', 'trackNumber'];
const albumOrder = [byAlbum, ...trackOrder];

function songSortKeys(sortBy: SongListSort) {
    switch (sortBy) {
        case SongListSort.ALBUM:
            return albumOrder;
        case SongListSort.ALBUM_ARTIST:
            return [(song: Song) => song.albumArtists[0]?.name.toLowerCase(), ...albumOrder];
        case SongListSort.ARTIST:
            return [(song: Song) => song.artistName?.toLowerCase(), ...trackOrder];
        case SongListSort.BPM:
        case SongListSort.CHANNELS:
        case SongListSort.COMMENT:
        case SongListSort.DURATION:
        case SongListSort.PLAY_COUNT:
        case SongListSort.RELEASE_DATE:
        case SongListSort.RELEASE_YEAR:
        case SongListSort.YEAR:
            return [sortBy, ...albumOrder];
        case SongListSort.FAVORITED:
            return ['userFavorite', byName, ...albumOrder];
        case SongListSort.GENRE:
            return [(song: Song) => song.genres?.[0]?.name.toLowerCase(), ...albumOrder];
        case SongListSort.NAME:
            return [byName, byAlbum];
        case SongListSort.RATING:
            return ['userRating', byName, ...albumOrder];
        case SongListSort.RECENTLY_ADDED:
            return [byAddedDay, ...albumOrder];
        case SongListSort.RECENTLY_PLAYED:
            return ['lastPlayedAt', ...albumOrder];
        case SongListSort.SORT_NAME:
            return [bySortName];
        default:
            return null;
    }
}

export const sortSongList = (songs: Song[], sortBy: SongListSort, sortOrder: SortOrder) => {
    const ascending = sortOrder === SortOrder.ASC;
    if (sortBy === SongListSort.ID) return ascending ? [...songs] : [...songs].reverse();
    if (sortBy === SongListSort.RANDOM) return shuffle(songs);
    const keys = songSortKeys(sortBy);
    return keys
        ? orderBy(
              songs,
              keys,
              keys.map(() => (ascending ? 'asc' : 'desc')),
          )
        : songs;
};

function fetchedGroup(song: Song, ids: Set<string>, type: LibraryItem) {
    switch (type) {
        case LibraryItem.ALBUM:
            return song.albumId;
        case LibraryItem.ALBUM_ARTIST:
            return song.albumArtists.find((artist) => ids.has(artist.id))?.id;
        case LibraryItem.ARTIST:
            return song.artists.find((artist) => ids.has(artist.id))?.id;
        case LibraryItem.GENRE:
            return song.genres.find((genre) => ids.has(genre.id))?.id;
        case LibraryItem.PLAYLIST:
            return song.playlistItemId;
        default:
            return undefined;
    }
}

export const sortSongsByFetchedOrder = (
    songs: Song[],
    fetchedIds: string[],
    itemType: LibraryItem,
): Song[] => {
    if (itemType === LibraryItem.FOLDER) return songs;
    const groups = new Map<string, Song[]>();
    const ids = new Set(fetchedIds);
    for (const song of songs) {
        const id = fetchedGroup(song, ids, itemType);
        if (!id || !ids.has(id)) continue;
        const group = groups.get(id);
        if (group) group.push(song);
        else groups.set(id, [song]);
    }

    // The album artist API already supplies songs in the intended order.
    const sortGroup = (group: Song[]) =>
        itemType === LibraryItem.ALBUM_ARTIST ? group : orderBy(group, trackOrder);
    for (const [id, group] of groups) groups.set(id, sortGroup(group));
    const result: Song[] = [];
    for (const id of fetchedIds) {
        const group = groups.get(id);
        if (group) result.push(...group);
    }
    const matchedIds = new Set(result.map((song) => song.id));
    const unmatched = songs.filter((song) => !matchedIds.has(song.id));
    if (unmatched.length) result.push(...sortGroup(unmatched));
    return result;
};

export const sortAlbumArtistList = (
    artists: AlbumArtist[],
    sortBy: AlbumArtistListSort | ArtistListSort,
    sortOrder: SortOrder,
) => {
    const order = sortOrder === SortOrder.ASC ? 'asc' : 'desc';
    switch (sortBy) {
        case AlbumArtistListSort.ALBUM_COUNT:
            return orderBy(artists, ['albumCount', byName], [order, 'asc']);
        case AlbumArtistListSort.FAVORITED:
            return orderBy(artists, ['starred'], [order]);
        case AlbumArtistListSort.NAME:
            return orderBy(artists, [byName], [order]);
        case AlbumArtistListSort.RATING:
            return orderBy(artists, ['userRating'], [order]);
        default:
            return artists;
    }
};

function dateOrYear(date: Album['releaseDate'], year: Album['releaseYear']) {
    if (date) return new Date(date).getTime();
    return year ? new Date(year, 0, 1).getTime() : 0;
}

export const sortAlbumList = (albums: Album[], sortBy: AlbumListSort, sortOrder: SortOrder) => {
    const order = sortOrder === SortOrder.ASC ? 'asc' : 'desc';
    switch (sortBy) {
        case AlbumListSort.ALBUM_ARTIST:
            return orderBy(albums, ['albumArtist', byName], [order, 'asc']);
        case AlbumListSort.DURATION:
        case AlbumListSort.PLAY_COUNT:
        case AlbumListSort.SONG_COUNT:
            return orderBy(albums, [sortBy], [order]);
        case AlbumListSort.FAVORITED:
            return orderBy(albums, ['starred'], [order]);
        case AlbumListSort.ID:
            return sortOrder === SortOrder.DESC ? [...albums].reverse() : albums;
        case AlbumListSort.NAME:
            return orderBy(albums, [byName], [order]);
        case AlbumListSort.RANDOM:
            return shuffle(albums);
        case AlbumListSort.RATING:
            return orderBy(albums, ['userRating'], [order]);
        case AlbumListSort.RECENTLY_ADDED:
            return orderBy(albums, ['createdAt'], [order]);
        case AlbumListSort.RECENTLY_PLAYED:
            return orderBy(albums, ['lastPlayedAt'], [order]);
        case AlbumListSort.RELEASE_DATE:
            return orderBy(
                albums,
                [
                    (album) => dateOrYear(album.originalDate, album.originalYear),
                    (album) => dateOrYear(album.releaseDate, album.releaseYear),
                    byName,
                ],
                [order, order, 'asc'],
            );
        case AlbumListSort.SORT_NAME:
            return orderBy(albums, [bySortName], [order]);
        case AlbumListSort.YEAR:
            return orderBy(albums, ['releaseYear'], [order]);
        default:
            return albums;
    }
};

export const replacePathPrefix = (path: string, replacePrefix?: string, addPrefix?: string) => {
    let newPath = path;
    if (replacePrefix && newPath.startsWith(replacePrefix)) {
        newPath = newPath.slice(replacePrefix.length);
    }

    return addPrefix ? addPrefix + newPath : newPath;
};

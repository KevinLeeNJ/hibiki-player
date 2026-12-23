import { useTranslation } from 'react-i18next';

import { useSortByFilter } from '/@/renderer/features/shared/hooks/use-sort-by-filter';
import { useCurrentServer } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import {
    AlbumListSort,
    ArtistListSort,
    GenreListSort,
    LibraryItem,
    PlaylistListSort,
    ServerType,
    SongListSort,
} from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

interface SortByFilterItem {
    nameKey: string;
    nameParams?: { count: number };
    value: string;
}

const option = (
    value: string,
    nameKey: string,
    nameParams?: { count: number },
): SortByFilterItem => ({
    nameKey,
    nameParams,
    value,
});

interface ListSortByDropdownProps {
    defaultSortByValue: string;
    disabled?: boolean;
    itemType: LibraryItem;
    listKey: ItemListKey;
    onChange?: (value: string) => void;
    target?: React.ReactNode;
}

export const ListSortByDropdown = ({
    defaultSortByValue,
    disabled,
    itemType,
    listKey,
    onChange,
    target,
}: ListSortByDropdownProps) => {
    const { setSortBy, sortBy } = useSortByFilter<string>(defaultSortByValue, listKey);

    return (
        <ListSortByDropdownControlled
            disabled={disabled}
            itemType={itemType}
            setSortBy={(value) => {
                setSortBy(value);
                onChange?.(value);
            }}
            sortBy={sortBy}
            target={target}
        />
    );
};

interface ListSortByDropdownControlledProps {
    disabled?: boolean;
    filters?: SortByFilterItem[];
    itemType: LibraryItem;
    setSortBy: (value: string) => void;
    sortBy: string;
    target?: React.ReactNode;
}

export const ListSortByDropdownControlled = ({
    disabled,
    filters,
    itemType,
    setSortBy,
    sortBy,
    target,
}: ListSortByDropdownControlledProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();

    const availableFilters = filters ?? FILTERS[itemType]?.[server.type] ?? [];
    const activeFilter = availableFilters.find((f) => f.value === sortBy);
    const label = (filter: SortByFilterItem) => t(filter.nameKey, filter.nameParams);

    return (
        <DropdownMenu disabled={disabled} position="bottom-start">
            <DropdownMenu.Target>
                {target ? (
                    target
                ) : (
                    <Button disabled={disabled} variant="subtle">
                        {activeFilter ? label(activeFilter) : '—'}
                    </Button>
                )}
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown>
                {availableFilters.map((f) => (
                    <DropdownMenu.Item
                        isSelected={f.value === sortBy}
                        key={`filter-${f.value}`}
                        onClick={() => setSortBy(f.value)}
                        value={f.value}
                    >
                        {label(f)}
                    </DropdownMenu.Item>
                ))}
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    );
};

export const CLIENT_SIDE_SONG_FILTERS = [
    option(SongListSort.ID, 'filter.id'),
    option(SongListSort.ALBUM, 'filter.album'),
    option(SongListSort.ALBUM_ARTIST, 'filter.albumArtist'),
    option(SongListSort.ARTIST, 'filter.artist'),
    option(SongListSort.BPM, 'filter.bpm'),
    option(SongListSort.CHANNELS, 'common.channel', { count: 2 }),
    option(SongListSort.COMMENT, 'filter.comment'),
    option(SongListSort.DURATION, 'filter.duration'),
    option(SongListSort.FAVORITED, 'filter.isFavorited'),
    option(SongListSort.GENRE, 'filter.genre'),
    option(SongListSort.NAME, 'filter.name'),
    option(SongListSort.RANDOM, 'filter.random'),
    option(SongListSort.SORT_NAME, 'filter.sortName'),
    option(SongListSort.PLAY_COUNT, 'filter.playCount'),
    option(SongListSort.RATING, 'filter.rating'),
    option(SongListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
    option(SongListSort.RECENTLY_PLAYED, 'filter.recentlyPlayed'),
    option(SongListSort.RELEASE_YEAR, 'filter.releaseYear'),
    option(SongListSort.YEAR, 'filter.year'),
];

export const CLIENT_SIDE_ALBUM_FILTERS = [
    option(AlbumListSort.ALBUM_ARTIST, 'filter.albumArtist'),
    option(AlbumListSort.ID, 'filter.id'),
    option(AlbumListSort.DURATION, 'filter.duration'),
    option(AlbumListSort.FAVORITED, 'filter.favorited'),
    option(AlbumListSort.NAME, 'filter.name'),
    option(AlbumListSort.SORT_NAME, 'filter.sortName'),
    option(AlbumListSort.PLAY_COUNT, 'filter.playCount'),
    option(AlbumListSort.RANDOM, 'filter.random'),
    option(AlbumListSort.RATING, 'filter.rating'),
    option(AlbumListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
    option(AlbumListSort.RECENTLY_PLAYED, 'filter.recentlyPlayed'),
    option(AlbumListSort.RELEASE_DATE, 'filter.releaseDate'),
    option(AlbumListSort.YEAR, 'filter.releaseYear'),
    option(AlbumListSort.SONG_COUNT, 'filter.songCount'),
];

type ServerFilters = Partial<Record<ServerType, SortByFilterItem[]>>;

const ALBUM_LIST_FILTERS: ServerFilters = {
    [ServerType.JELLYFIN]: [
        option(AlbumListSort.ALBUM_ARTIST, 'filter.albumArtist'),
        option(AlbumListSort.ID, 'filter.id'),
        option(AlbumListSort.COMMUNITY_RATING, 'filter.communityRating'),
        option(AlbumListSort.CRITIC_RATING, 'filter.criticRating'),
        option(AlbumListSort.NAME, 'filter.name'),
        option(AlbumListSort.PLAY_COUNT, 'filter.playCount'),
        option(AlbumListSort.RANDOM, 'filter.random'),
        option(AlbumListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
        option(AlbumListSort.RELEASE_DATE, 'filter.releaseDate'),
    ],
    [ServerType.NAVIDROME]: [
        option(AlbumListSort.ALBUM_ARTIST, 'filter.albumArtist'),
        option(AlbumListSort.ID, 'filter.id'),
        option(AlbumListSort.ARTIST, 'filter.artist'),
        option(AlbumListSort.DURATION, 'filter.duration'),
        option(AlbumListSort.PLAY_COUNT, 'filter.mostPlayed'),
        option(AlbumListSort.NAME, 'filter.name'),
        option(AlbumListSort.RANDOM, 'filter.random'),
        option(AlbumListSort.RATING, 'filter.rating'),
        option(AlbumListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
        option(AlbumListSort.RECENTLY_PLAYED, 'filter.recentlyPlayed'),
        option(AlbumListSort.SONG_COUNT, 'filter.songCount'),
        option(AlbumListSort.FAVORITED, 'filter.favorited'),
        option(AlbumListSort.YEAR, 'filter.releaseYear'),
    ],
    [ServerType.SUBSONIC]: [
        option(AlbumListSort.ALBUM_ARTIST, 'filter.albumArtist'),
        option(AlbumListSort.ID, 'filter.id'),
        option(AlbumListSort.PLAY_COUNT, 'filter.mostPlayed'),
        option(AlbumListSort.NAME, 'filter.name'),
        option(AlbumListSort.RANDOM, 'filter.random'),
        option(AlbumListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
        option(AlbumListSort.RECENTLY_PLAYED, 'filter.recentlyPlayed'),
        option(AlbumListSort.FAVORITED, 'filter.favorited'),
        option(AlbumListSort.YEAR, 'filter.releaseYear'),
    ],
};
ALBUM_LIST_FILTERS[ServerType.LOCAL] = CLIENT_SIDE_ALBUM_FILTERS;

const SONG_LIST_FILTERS: ServerFilters = {
    [ServerType.JELLYFIN]: [
        option(SongListSort.ALBUM, 'filter.album'),
        option(SongListSort.ALBUM_ARTIST, 'filter.albumArtist'),
        option(SongListSort.ARTIST, 'filter.artist'),
        option(SongListSort.DURATION, 'filter.duration'),
        option(SongListSort.PLAY_COUNT, 'filter.playCount'),
        option(SongListSort.NAME, 'filter.name'),
        option(SongListSort.RANDOM, 'filter.random'),
        option(SongListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
        option(SongListSort.RECENTLY_PLAYED, 'filter.recentlyPlayed'),
        option(SongListSort.RELEASE_DATE, 'filter.releaseDate'),
    ],
    [ServerType.NAVIDROME]: [
        option(SongListSort.ALBUM, 'filter.album'),
        option(SongListSort.ALBUM_ARTIST, 'filter.albumArtist'),
        option(SongListSort.ARTIST, 'filter.artist'),
        option(SongListSort.BPM, 'filter.bpm'),
        option(SongListSort.CHANNELS, 'common.channel', { count: 2 }),
        option(SongListSort.COMMENT, 'filter.comment'),
        option(SongListSort.DURATION, 'filter.duration'),
        option(SongListSort.FAVORITED, 'filter.isFavorited'),
        option(SongListSort.GENRE, 'filter.genre'),
        option(SongListSort.NAME, 'filter.name'),
        option(SongListSort.PLAY_COUNT, 'filter.playCount'),
        option(SongListSort.RANDOM, 'filter.random'),
        option(SongListSort.RATING, 'filter.rating'),
        option(SongListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
        option(SongListSort.RECENTLY_PLAYED, 'filter.recentlyPlayed'),
        option(SongListSort.RELEASE_YEAR, 'filter.releaseYear'),
        option(SongListSort.YEAR, 'filter.year'),
    ],
    [ServerType.SUBSONIC]: [option(SongListSort.NAME, 'filter.name')],
};
SONG_LIST_FILTERS[ServerType.LOCAL] = CLIENT_SIDE_SONG_FILTERS;

const FOLDER_LIST_FILTERS: ServerFilters = {
    [ServerType.JELLYFIN]: [
        option(SongListSort.ID, 'filter.id'),
        ...(SONG_LIST_FILTERS[ServerType.JELLYFIN] || []),
    ],
    [ServerType.NAVIDROME]: [
        option(SongListSort.ID, 'filter.id'),
        ...(SONG_LIST_FILTERS[ServerType.NAVIDROME] || []),
    ],
    [ServerType.SUBSONIC]: [
        option(SongListSort.ID, 'filter.id'),
        ...(SONG_LIST_FILTERS[ServerType.SUBSONIC] || []),
    ],
};
FOLDER_LIST_FILTERS[ServerType.LOCAL] = CLIENT_SIDE_SONG_FILTERS;

const PLAYLIST_SONG_LIST_FILTERS: ServerFilters = {
    [ServerType.JELLYFIN]: CLIENT_SIDE_SONG_FILTERS,
    [ServerType.LOCAL]: CLIENT_SIDE_SONG_FILTERS,
    [ServerType.NAVIDROME]: CLIENT_SIDE_SONG_FILTERS,
    [ServerType.SUBSONIC]: CLIENT_SIDE_SONG_FILTERS,
};

const ARTIST_LIST_FILTERS: ServerFilters = {
    [ServerType.JELLYFIN]: [
        option(ArtistListSort.ALBUM, 'filter.album'),
        option(ArtistListSort.DURATION, 'filter.duration'),
        option(ArtistListSort.NAME, 'filter.name'),
        option(ArtistListSort.RANDOM, 'filter.random'),
        option(ArtistListSort.RECENTLY_ADDED, 'filter.recentlyAdded'),
    ],
    [ServerType.NAVIDROME]: [
        option(ArtistListSort.ALBUM_COUNT, 'filter.albumCount'),
        option(ArtistListSort.FAVORITED, 'filter.isFavorited'),
        option(ArtistListSort.PLAY_COUNT, 'filter.mostPlayed'),
        option(ArtistListSort.NAME, 'filter.name'),
        option(ArtistListSort.RATING, 'filter.rating'),
        option(ArtistListSort.SONG_COUNT, 'filter.songCount'),
    ],
    [ServerType.SUBSONIC]: [
        option(ArtistListSort.ALBUM_COUNT, 'filter.albumCount'),
        option(ArtistListSort.FAVORITED, 'filter.isFavorited'),
        option(ArtistListSort.NAME, 'filter.name'),
        option(ArtistListSort.RATING, 'filter.rating'),
    ],
};
ARTIST_LIST_FILTERS[ServerType.LOCAL] = ARTIST_LIST_FILTERS[ServerType.NAVIDROME];

const GENRE_LIST_FILTERS: ServerFilters = {
    [ServerType.JELLYFIN]: [option(GenreListSort.NAME, 'filter.name')],
    [ServerType.NAVIDROME]: [
        option(GenreListSort.ALBUM_COUNT, 'filter.albumCount'),
        option(GenreListSort.NAME, 'filter.name'),
        option(GenreListSort.SONG_COUNT, 'filter.songCount'),
    ],
    [ServerType.SUBSONIC]: [
        option(GenreListSort.ALBUM_COUNT, 'filter.albumCount'),
        option(GenreListSort.NAME, 'filter.name'),
        option(GenreListSort.SONG_COUNT, 'filter.songCount'),
    ],
};
GENRE_LIST_FILTERS[ServerType.LOCAL] = GENRE_LIST_FILTERS[ServerType.NAVIDROME];

const PLAYLIST_LIST_FILTERS: ServerFilters = {
    [ServerType.JELLYFIN]: [
        option(PlaylistListSort.DURATION, 'filter.duration'),
        option(PlaylistListSort.NAME, 'filter.name'),
        option(PlaylistListSort.SONG_COUNT, 'filter.songCount'),
    ],
    [ServerType.NAVIDROME]: [
        option(PlaylistListSort.DURATION, 'filter.duration'),
        option(PlaylistListSort.NAME, 'filter.name'),
        option(PlaylistListSort.OWNER, 'filter.owner'),
        option(PlaylistListSort.PUBLIC, 'filter.isPublic'),
        option(PlaylistListSort.SONG_COUNT, 'filter.songCount'),
        option(PlaylistListSort.UPDATED_AT, 'filter.recentlyUpdated'),
    ],
    [ServerType.SUBSONIC]: [option(PlaylistListSort.NAME, 'filter.name')],
};
PLAYLIST_LIST_FILTERS[ServerType.LOCAL] = PLAYLIST_LIST_FILTERS[ServerType.NAVIDROME];

const FILTERS: Partial<Record<LibraryItem, ServerFilters>> = {
    [LibraryItem.ALBUM]: ALBUM_LIST_FILTERS,
    [LibraryItem.ALBUM_ARTIST]: ARTIST_LIST_FILTERS,
    [LibraryItem.ARTIST]: ARTIST_LIST_FILTERS,
    [LibraryItem.FOLDER]: FOLDER_LIST_FILTERS,
    [LibraryItem.GENRE]: GENRE_LIST_FILTERS,
    [LibraryItem.PLAYLIST]: PLAYLIST_LIST_FILTERS,
    [LibraryItem.PLAYLIST_SONG]: PLAYLIST_SONG_LIST_FILTERS,
    [LibraryItem.SONG]: SONG_LIST_FILTERS,
};

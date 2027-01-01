import { useSuspenseQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useListContext } from '/@/renderer/context/list-context';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import {
    isOnlineArtistId,
    parseOnlineArtistId,
} from '/@/renderer/features/artists/api/merge-streaming';
import { useGenreList } from '/@/renderer/features/genres/api/genres-api';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { useCurrentServerId } from '/@/renderer/store';

export const AlbumArtistTitle = () => {
    const { id } = useListContext();

    if (isOnlineArtistId(id)) {
        const parsed = parseOnlineArtistId(id);
        return (
            <LibraryHeaderBar.Title>
                {parsed?.name || parsed?.artistId || '—'}
            </LibraryHeaderBar.Title>
        );
    }

    return <LocalAlbumArtistTitle id={id!} />;
};

const LocalAlbumArtistTitle = ({ id }: { id: string }) => {
    const serverId = useCurrentServerId();

    const { data: albumArtist } = useSuspenseQuery(
        artistsQueries.albumArtistDetail({
            query: { id },
            serverId,
        }),
    );

    return <LibraryHeaderBar.Title>{albumArtist?.name || '—'}</LibraryHeaderBar.Title>;
};

export const GenreTitle = () => {
    const { id } = useListContext();
    const { data: genres } = useGenreList();

    const name = useMemo(() => {
        return genres?.items.find((g) => g.id === id)?.name || '—';
    }, [id, genres]);

    return <LibraryHeaderBar.Title>{name}</LibraryHeaderBar.Title>;
};

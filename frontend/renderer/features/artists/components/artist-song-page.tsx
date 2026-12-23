import { useSuspenseQuery } from '@tanstack/react-query';
import { ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { ArtistSongTable } from './artist-song-table';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { ListContext } from '/@/renderer/context/list-context';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { useCurrentServer } from '/@/renderer/store/auth.store';
import { Badge } from '/@/shared/components/badge/badge';
import { LibraryItem, Song } from '/@/shared/types/domain-types';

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
    const serverId = useCurrentServer()?.id;
    const { data } = useSuspenseQuery(
        artistsQueries.albumArtistDetail({ query: { id }, serverId }),
    );
    return { id, name: data?.name, serverId };
}

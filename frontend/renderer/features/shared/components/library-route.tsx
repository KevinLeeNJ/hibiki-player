import { type ReactNode, useMemo, useState } from 'react';
import { useParams } from 'react-router';

import { ListContext } from '/@/renderer/context/list-context';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { usePageSidebar } from '/@/renderer/store/app.store';
import { ItemListKey } from '/@/shared/types/types';

interface Props {
    children: ReactNode;
    header: ReactNode;
    listKey: ItemListKey;
}

export function LibraryRoute(props: Props) {
    const Page =
        props.listKey === ItemListKey.ALBUM || props.listKey === ItemListKey.SONG
            ? FilteredPage
            : LibraryPage;
    return (
        <PageErrorBoundary>
            <Page {...props} />
        </PageErrorBoundary>
    );
}

function FilteredPage({ children, header, listKey }: Props) {
    const { albumArtistId, genreId } = useParams();
    const album = listKey === ItemListKey.ALBUM;
    const { customFilters, pageKey } = useMemo(() => {
        if (albumArtistId)
            return {
                customFilters: { artistIds: [albumArtistId] },
                pageKey: album ? ItemListKey.ALBUM_ARTIST_ALBUM : ItemListKey.ALBUM_ARTIST_SONG,
            };
        if (genreId)
            return {
                customFilters: { genreIds: [genreId] },
                pageKey: album ? ItemListKey.GENRE_ALBUM : ItemListKey.GENRE_SONG,
            };
        return { customFilters: {}, pageKey: listKey };
    }, [album, albumArtistId, genreId, listKey]);
    const [isSidebarOpen, setIsSidebarOpen] = usePageSidebar(pageKey);
    const [itemCount, setItemCount] = useState<number>();
    return (
        <AnimatedPage>
            <ListContext.Provider
                value={{
                    customFilters,
                    id: albumArtistId ?? genreId,
                    isSidebarOpen,
                    itemCount,
                    pageKey,
                    setIsSidebarOpen,
                    setItemCount,
                }}
            >
                {header}
                <ListWithSidebarContainer>{children}</ListWithSidebarContainer>
            </ListContext.Provider>
        </AnimatedPage>
    );
}

function LibraryPage({ children, header, listKey }: Props) {
    const [itemCount, setItemCount] = useState<number>();
    const { playlistId } = useParams();
    const id = listKey === ItemListKey.PLAYLIST ? playlistId : undefined;
    const context = useMemo(
        () => ({ id, itemCount, pageKey: listKey, setItemCount }),
        [id, itemCount, listKey],
    );
    return (
        <AnimatedPage>
            <ListContext.Provider value={context}>
                {header}
                {children}
            </ListContext.Provider>
        </AnimatedPage>
    );
}

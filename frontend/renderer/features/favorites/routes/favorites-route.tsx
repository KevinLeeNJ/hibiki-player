import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { ListContext } from '/@/renderer/context/list-context';
import { FavoritesContent } from '/@/renderer/features/favorites/components/favorites-content';
import { FavoritesHeader } from '/@/renderer/features/favorites/components/favorites-header';
import { OnlineFavoritesContent } from '/@/renderer/features/favorites/components/online-favorites-content';
import { useLoggedInPlaylistPlatforms } from '/@/renderer/features/playlists/api/online-playlists';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { StreamingPlaylistPlatform } from '/@/shared/backend/streaming';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const FavoritesRoute = () => {
    const [searchParams] = useSearchParams();
    const itemType = (searchParams.get('type') as LibraryItem) || LibraryItem.SONG;
    const rawSource = searchParams.get('source') ?? 'library';
    const loggedInPlatforms = useLoggedInPlaylistPlatforms();
    const activePlatform = loggedInPlatforms.includes(rawSource as StreamingPlaylistPlatform)
        ? (rawSource as StreamingPlaylistPlatform)
        : undefined;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    const [onlineSearchTerm, setOnlineSearchTerm] = useState('');
    const [onPlayOnline, setOnPlayOnline] = useState<(() => void) | null>(null);

    useEffect(() => {
        setOnlineSearchTerm('');
    }, [activePlatform]);

    const handleOnlinePlayRef = useCallback((fn: (() => void) | null) => {
        setOnPlayOnline(() => fn);
    }, []);

    const getPageKey = (type: LibraryItem): ItemListKey => {
        switch (type) {
            case LibraryItem.ALBUM:
                return ItemListKey.ALBUM;
            case LibraryItem.ALBUM_ARTIST:
                return ItemListKey.ALBUM_ARTIST;
            case LibraryItem.SONG:
                return ItemListKey.SONG;
            default:
                return ItemListKey.SONG;
        }
    };

    const pageKey = useMemo(() => getPageKey(itemType), [itemType]);

    const customFilters = useMemo(() => {
        switch (itemType) {
            case LibraryItem.ALBUM:
                return { favorite: true };
            case LibraryItem.ALBUM_ARTIST:
                return { favorite: true };
            case LibraryItem.SONG:
                return { favorite: true };
            default:
                return {};
        }
    }, [itemType]);

    const providerValue = useMemo(() => {
        return {
            customFilters,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [customFilters, itemCount, pageKey]);

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                <FavoritesHeader
                    activePlatform={activePlatform}
                    itemType={itemType}
                    loggedInPlatforms={loggedInPlatforms}
                    onlineSearchTerm={onlineSearchTerm}
                    onOnlineSearchChange={setOnlineSearchTerm}
                    onPlayOnline={onPlayOnline}
                />
                {activePlatform ? (
                    <OnlineFavoritesContent
                        onPlayRef={handleOnlinePlayRef}
                        onSearchTermChange={setOnlineSearchTerm}
                        platform={activePlatform}
                        searchTerm={onlineSearchTerm}
                    />
                ) : (
                    <FavoritesContent itemType={itemType} />
                )}
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const FavoritesRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <FavoritesRoute />
        </PageErrorBoundary>
    );
};

export default FavoritesRouteWithBoundary;

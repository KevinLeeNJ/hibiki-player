import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { SidebarItemType, useSidebarItems } from '/@/renderer/store/settings.store';

interface UseTranslatedSidebarItemsOptions {
    includeContainers?: boolean;
    wrapArtistLabel?: boolean;
}

export function useTranslatedSidebarItems({
    includeContainers = true,
    wrapArtistLabel = false,
}: UseTranslatedSidebarItemsOptions = {}): SidebarItemType[] {
    const { t } = useTranslation();
    const sidebarItems = useSidebarItems();

    const translatedSidebarItemMap = useMemo(() => {
        const artistLabel = t('page.sidebar.albumArtists');
        return {
            Albums: t('page.sidebar.albums'),
            Artists: wrapArtistLabel ? artistLabel.replace(' ', '\n') : artistLabel,
            'Artists-all': t('page.sidebar.artists'),
            ...(includeContainers
                ? {
                      Collections: t('page.sidebar.collections'),
                      Folders: t('page.sidebar.folders'),
                  }
                : {}),
            Favorites: t('page.sidebar.favorites'),
            Genres: t('page.sidebar.genres'),
            Home: t('page.sidebar.home'),
            'Now Playing': t('page.sidebar.nowPlaying'),
            Playlists: t('page.sidebar.playlists'),
            Search: t('page.sidebar.search'),
            Settings: t('page.sidebar.settings'),
            Tracks: t('page.sidebar.tracks'),
        };
    }, [includeContainers, t, wrapArtistLabel]);

    return useMemo(() => {
        if (!sidebarItems) return [];

        return sidebarItems
            .filter((item) => !item.disabled)
            .map((item) => ({
                ...item,
                label:
                    translatedSidebarItemMap[item.id as keyof typeof translatedSidebarItemMap] ??
                    item.label,
            }));
    }, [sidebarItems, translatedSidebarItemMap]);
}

import { lazy, Suspense } from 'react';
import { HashRouter, Route, Routes } from 'react-router';

import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { AuthenticationOutlet } from '/@/renderer/layouts/authentication-outlet';
import { ResponsiveLayout } from '/@/renderer/layouts/responsive-layout';
import { AppOutlet } from '/@/renderer/router/app-outlet';
import {
    loadAlbumArtistListRoute,
    loadAlbumListRoute,
    loadArtistListRoute,
    loadFavoritesRoute,
    loadFolderListRoute,
    loadGenreListRoute,
    loadHomeRoute,
    loadSongListRoute,
} from '/@/renderer/router/route-preload';
import { AppRoute } from '/@/renderer/router/routes';
import { TitlebarOutlet } from '/@/renderer/router/titlebar-outlet';
import {
    BaseContextModal,
    ModalsProvider,
    type ModalsProviderProps,
} from '/@/shared/components/modal/modal';
import { Spinner } from '/@/shared/components/spinner/spinner';

const NowPlayingRoute = lazy(
    () => import('/@/renderer/features/now-playing/routes/now-playing-route'),
);

const AlbumListRoute = lazy(loadAlbumListRoute);

const SongListRoute = lazy(loadSongListRoute);

const PlaylistDetailSongListRoute = lazy(
    () => import('/@/renderer/features/playlists/routes/playlist-detail-song-list-route'),
);

const PlaylistListRoute = lazy(
    () => import('/@/renderer/features/playlists/routes/playlist-list-route'),
);

const ActionRequiredRoute = lazy(
    () => import('/@/renderer/features/action-required/routes/action-required-route'),
);

const InvalidRoute = lazy(
    () => import('/@/renderer/features/action-required/routes/invalid-route'),
);

const LoginRoute = lazy(() => import('/@/renderer/features/login/routes/login-route'));

const NoNetworkRoute = lazy(
    () => import('/@/renderer/features/action-required/routes/no-network-route'),
);

const HomeRoute = lazy(loadHomeRoute);

const ArtistListRoute = lazy(loadArtistListRoute);

const AlbumArtistListRoute = lazy(loadAlbumArtistListRoute);

const AlbumArtistDetailRoute = lazy(
    () => import('/@/renderer/features/artists/routes/album-artist-detail-route'),
);

const AlbumArtistDetailTopSongsListRoute = lazy(
    () => import('../features/artists/routes/album-artist-detail-top-songs-list-route'),
);

const AlbumArtistDetailFavoriteSongsListRoute = lazy(
    () => import('../features/artists/routes/album-artist-detail-favorite-songs-list-route'),
);

const AlbumDetailRoute = lazy(
    () => import('/@/renderer/features/albums/routes/album-detail-route'),
);

const DummyAlbumDetailRoute = lazy(
    () => import('/@/renderer/features/albums/routes/dummy-album-detail-route'),
);

const GenreListRoute = lazy(loadGenreListRoute);

const GenreDetailRoute = lazy(
    () => import('/@/renderer/features/genres/routes/genre-detail-route'),
);

const FolderListRoute = lazy(loadFolderListRoute);

const SearchRoute = lazy(() => import('/@/renderer/features/search/routes/search-route'));

const FavoritesRoute = lazy(loadFavoritesRoute);

const SettingsRoute = lazy(() => import('/@/renderer/features/settings/routes/settings-route'));

type Modal = NonNullable<ModalsProviderProps['modals']>[string];

function lazyModal(load: () => Promise<Modal>): Modal {
    const Component = lazy(async () => ({ default: await load() }));
    return function LazyModal(props) {
        return (
            <Suspense fallback={<Spinner container />}>
                <Component {...props} />
            </Suspense>
        );
    };
}

const appRouterModals = {
    addToPlaylist: lazyModal(() =>
        import('/@/renderer/features/playlists/components/add-to-playlist-context-modal').then(
            (m) => m.AddToPlaylistContextModal,
        ),
    ),
    base: BaseContextModal,
    fullScreenPlayerSettings: lazyModal(() =>
        import('/@/renderer/features/player/components/full-screen-player-settings-form').then(
            (m) => m.FullScreenPlayerSettingsForm,
        ),
    ),
    listConfigSettings: lazyModal(() =>
        import('/@/renderer/features/shared/components/list-config-settings-modal').then(
            (m) => m.ListConfigSettingsContextModal,
        ),
    ),
    lyricsSettings: lazyModal(() =>
        import('/@/renderer/features/lyrics/components/lyrics-settings-modal').then(
            (m) => m.LyricsSettingsContextModal,
        ),
    ),
    saveAndReplace: lazyModal(() =>
        import('/@/renderer/features/playlists/components/save-and-replace-context-modal').then(
            (m) => m.SaveAndReplaceContextModal,
        ),
    ),
    settings: lazyModal(() =>
        import('/@/renderer/features/settings/components/settings-content').then(
            (m) => m.SettingsContent,
        ),
    ),
    shareItem: lazyModal(() =>
        import('/@/renderer/features/sharing/components/share-item-context-modal').then(
            (m) => m.ShareItemContextModal,
        ),
    ),
    shuffleAll: lazyModal(() =>
        import('/@/renderer/features/player/components/shuffle-all-modal').then(
            (m) => m.ShuffleAllContextModal,
        ),
    ),
    updatePlaylist: lazyModal(() =>
        import('/@/renderer/features/playlists/components/update-playlist-form').then(
            (m) => m.UpdatePlaylistContextModal,
        ),
    ),
    visualizerSettings: lazyModal(() =>
        import('/@/renderer/features/visualizer/components/audiomotionanalyzer/visualizer-settings-form').then(
            (m) => m.VisualizerSettingsForm,
        ),
    ),
};

export const AppRouter = () => {
    const router = (
        <HashRouter useTransitions={false}>
            <ModalsProvider modals={appRouterModals}>
                <PageErrorBoundary root>
                    <Routes>
                        <Route element={<AuthenticationOutlet />}>
                            <Route element={<TitlebarOutlet />}>
                                <Route element={<AppOutlet />}>
                                    <Route element={<ResponsiveLayout />}>
                                        <Route element={<HomeRoute />} index />
                                        <Route element={<HomeRoute />} path={AppRoute.HOME} />
                                        <Route element={<SearchRoute />} path={AppRoute.SEARCH} />
                                        <Route
                                            element={<FavoritesRoute />}
                                            path={AppRoute.FAVORITES}
                                        />
                                        <Route
                                            element={<SettingsRoute />}
                                            path={AppRoute.SETTINGS}
                                        />
                                        <Route
                                            element={<NowPlayingRoute />}
                                            path={AppRoute.NOW_PLAYING}
                                        />
                                        <Route path={AppRoute.LIBRARY_GENRES}>
                                            <Route element={<GenreListRoute />} index />
                                            <Route
                                                element={<GenreDetailRoute />}
                                                path={AppRoute.LIBRARY_GENRES_DETAIL}
                                            />
                                        </Route>
                                        <Route
                                            element={<AlbumListRoute />}
                                            path={AppRoute.LIBRARY_ALBUMS}
                                        />
                                        <Route
                                            element={<AlbumDetailRoute />}
                                            path={AppRoute.LIBRARY_ALBUMS_DETAIL}
                                        />
                                        <Route
                                            element={<ArtistListRoute />}
                                            path={AppRoute.LIBRARY_ARTISTS}
                                        />
                                        <Route path={AppRoute.LIBRARY_ARTISTS_DETAIL}>
                                            <Route element={<AlbumArtistDetailRoute />} index />
                                            <Route
                                                element={<AlbumListRoute />}
                                                path={AppRoute.LIBRARY_ARTISTS_DETAIL_DISCOGRAPHY}
                                            />
                                            <Route
                                                element={<SongListRoute />}
                                                path={AppRoute.LIBRARY_ARTISTS_DETAIL_SONGS}
                                            />
                                            <Route
                                                element={<AlbumArtistDetailTopSongsListRoute />}
                                                path={AppRoute.LIBRARY_ARTISTS_DETAIL_TOP_SONGS}
                                            />
                                            <Route
                                                element={
                                                    <AlbumArtistDetailFavoriteSongsListRoute />
                                                }
                                                path={
                                                    AppRoute.LIBRARY_ARTISTS_DETAIL_FAVORITE_SONGS
                                                }
                                            />
                                        </Route>
                                        <Route
                                            element={<DummyAlbumDetailRoute />}
                                            path={AppRoute.FAKE_LIBRARY_ALBUM_DETAILS}
                                        />
                                        <Route
                                            element={<SongListRoute />}
                                            path={AppRoute.LIBRARY_SONGS}
                                        />
                                        <Route
                                            element={<FolderListRoute />}
                                            path={AppRoute.LIBRARY_FOLDERS}
                                        />
                                        <Route
                                            element={<PlaylistListRoute />}
                                            path={AppRoute.PLAYLISTS}
                                        />
                                        <Route
                                            element={<PlaylistDetailSongListRoute />}
                                            path={AppRoute.PLAYLISTS_DETAIL_SONGS}
                                        />
                                        <Route path={AppRoute.LIBRARY_ALBUM_ARTISTS}>
                                            <Route element={<AlbumArtistListRoute />} index />
                                            <Route path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}>
                                                <Route element={<AlbumArtistDetailRoute />} index />
                                                <Route
                                                    element={<AlbumListRoute />}
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_DISCOGRAPHY
                                                    }
                                                />
                                                <Route
                                                    element={<SongListRoute />}
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_SONGS
                                                    }
                                                />
                                                <Route
                                                    element={<AlbumArtistDetailTopSongsListRoute />}
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_TOP_SONGS
                                                    }
                                                />
                                                <Route
                                                    element={
                                                        <AlbumArtistDetailFavoriteSongsListRoute />
                                                    }
                                                    path={
                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_FAVORITE_SONGS
                                                    }
                                                />
                                            </Route>
                                        </Route>
                                        <Route element={<InvalidRoute />} path="*" />
                                    </Route>
                                </Route>
                            </Route>
                        </Route>
                        <Route element={<TitlebarOutlet />}>
                            <Route element={<ResponsiveLayout shell />}>
                                <Route
                                    element={<ActionRequiredRoute />}
                                    path={AppRoute.ACTION_REQUIRED}
                                />
                                <Route element={<LoginRoute />} path={AppRoute.LOGIN} />
                            </Route>
                            <Route element={<ResponsiveLayout />}>
                                <Route element={<NoNetworkRoute />} path={AppRoute.NO_NETWORK} />
                            </Route>
                        </Route>
                    </Routes>
                </PageErrorBoundary>
            </ModalsProvider>
        </HashRouter>
    );

    return router;
};

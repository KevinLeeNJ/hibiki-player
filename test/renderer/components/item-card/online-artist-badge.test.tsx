// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ItemCard } from '/@/renderer/components/item-card/item-card';
import { ItemCardControls } from '/@/renderer/components/item-card/item-card-controls';
import { useLibraryCover } from '/@/renderer/components/item-image/use-entity-cover';
import { Album, AlbumArtist, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => {}, type: '3rdParty' },
    useTranslation: () => ({
        t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
    }),
}));

vi.mock('/@/renderer/store', () => ({
    useShowFavorites: () => true,
    useShowRatings: () => true,
}));

vi.mock('/@/renderer/features/metadata-enrichment/use-metadata-enrichment', () => ({
    useEnrichedEntityImage: () => ({
        enrichedImageUrl: 'https://fallback.example/artist.jpg',
        isExternalFirst: true,
    }),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: ({ isLoading, src }: { isLoading?: boolean; src?: string }) => (
        <img alt="cover" data-loading={String(Boolean(isLoading))} src={src ?? ''} />
    ),
}));

vi.mock('/@/renderer/features/shared/mutations/create-favorite-mutation', () => ({
    useIsMutatingCreateFavorite: () => false,
}));
vi.mock('/@/renderer/features/shared/mutations/delete-favorite-mutation', () => ({
    useIsMutatingDeleteFavorite: () => false,
}));
vi.mock('/@/renderer/features/shared/mutations/set-rating-mutation', () => ({
    useIsMutatingRating: () => false,
}));

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});

function makeOnlineArtist(id: string, _serverId: string): AlbumArtist {
    return {
        _itemType: LibraryItem.ALBUM_ARTIST,
        _serverId,
        _serverType: ServerType.LOCAL,
        albumCount: null,
        biography: null,
        blurHash: null,
        dominantColor: null,
        duration: null,
        genres: [],
        id,
        imageId: null,
        imageUrl: 'https://platform.example/avatar.jpg',
        lastPlayedAt: null,
        mbz: null,
        missing: null,
        name: 'Online Artist',
        playCount: null,
        ratedAt: null,
        similarArtists: null,
        songCount: null,
        starredAt: null,
        thumbHash: null,
        userFavorite: false,
        userRating: null,
    };
}

function stubMatchMedia() {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
}

describe('Online platform badges and cover behavior', () => {
    it.each([
        ['wy', 'online:wy:artist:6452', 'online:wy', 'NetEase'],
        ['tx', 'online:tx:artist:0025NhlN2yWrP4', 'online:tx', 'QQ Music'],
        ['kg', 'online:kg:artist:100', 'online:kg', 'Kugou'],
        ['kw', 'online:kw:artist:200', 'online:kw', 'Kuwo'],
        ['mg', 'online:mg:artist:300', 'online:mg', 'Migu'],
        ['bili', 'online:bili:artist:name:Tester', 'online:bili', 'Bilibili'],
        ['lastfm', 'online:wy:artist:lastfm:AC%2FDC', 'online:wy', 'Last.fm'],
    ] as const)(
        'renders %s platform badge on round online artist ItemCard and preserves verified cover',
        (expectedPlatform, id, serverId, label) => {
            stubMatchMedia();
            const artist = makeOnlineArtist(id, serverId);
            render(
                <MantineProvider>
                    <MemoryRouter>
                        <ItemCard
                            data={artist}
                            isRound
                            itemType={LibraryItem.ALBUM_ARTIST}
                            rows={[{ format: (d) => d.name, id: 'name' }]}
                            type="poster"
                        />
                    </MemoryRouter>
                </MantineProvider>,
            );

            const badge = screen.getByTestId('online-platform-badge');
            expect(badge.getAttribute('data-online-platform')).toBe(expectedPlatform);
            expect(badge.getAttribute('aria-label')).toBe(label);

            const img = screen.getByAltText('cover');
            expect(img.getAttribute('src')).toBe('https://platform.example/avatar.jpg');
            expect(img.getAttribute('data-loading')).toBe('false');
        },
    );

    it('does not render platform badge on local library artist cards', () => {
        stubMatchMedia();
        const localArtist = {
            ...makeOnlineArtist('local-artist-1', 'local-server'),
            imageUrl: 'https://local.example/avatar.jpg',
        };
        render(
            <MantineProvider>
                <MemoryRouter>
                    <ItemCard
                        data={localArtist}
                        isRound
                        itemType={LibraryItem.ALBUM_ARTIST}
                        rows={[{ format: (d) => d.name, id: 'name' }]}
                        type="poster"
                    />
                </MemoryRouter>
            </MantineProvider>,
        );

        expect(screen.queryByTestId('online-platform-badge')).toBeNull();
    });

    it('renders platform badge on online album and song cards and hides favorite/rating controls', () => {
        stubMatchMedia();
        const onlineAlbum: Partial<Album> = {
            _itemType: LibraryItem.ALBUM,
            _serverId: 'online:tx',
            _serverType: ServerType.LOCAL,
            albumArtistName: 'Artist',
            albumArtists: [],
            artists: [],
            id: 'online:tx:album:001',
            imageId: null,
            imageUrl: 'https://tx.example/album.jpg',
            name: 'Online Album',
            userFavorite: false,
            userRating: null,
        };

        render(
            <MantineProvider>
                <MemoryRouter>
                    <ItemCard
                        data={onlineAlbum as Album}
                        itemType={LibraryItem.ALBUM}
                        rows={[{ format: (d) => d.name, id: 'name' }]}
                        type="poster"
                    />
                    <ItemCardControls
                        controls={{
                            onFavorite: vi.fn(),
                            onPlay: vi.fn(),
                            onRating: vi.fn(),
                        }}
                        item={onlineAlbum as Album}
                        itemType={LibraryItem.ALBUM}
                        showFavorite
                        showRating
                    />
                </MemoryRouter>
            </MantineProvider>,
        );

        const badge = screen.getByTestId('online-platform-badge');
        expect(badge.getAttribute('data-online-platform')).toBe('tx');
        // Play controls render, but favorite/rating buttons are suppressed for online items
        expect(screen.queryByRole('radiogroup')).toBeNull();
        expect(document.querySelector('[class*="favorite"]')).toBeNull();
    });

    it('does not defer primary cover in useLibraryCover for online songs with coverUrl', () => {
        const onlineSong = {
            _serverId: 'online:wy',
            duration: 180_000,
            id: 'online:wy:123',
            imageUrl: 'https://wy.example/song.jpg',
            name: 'Song',
        } as Song;

        function Probe() {
            const cover = useLibraryCover(onlineSong, LibraryItem.SONG, true);
            return <span data-loading={String(cover.isLoading)} data-src={cover.src ?? ''} />;
        }

        const { container } = render(<Probe />);
        const el = container.querySelector('span')!;
        expect(el.getAttribute('data-loading')).toBe('false');
        expect(el.getAttribute('data-src')).toBe('https://wy.example/song.jpg');
    });
});

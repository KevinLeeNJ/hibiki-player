import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
        value: vi.fn().mockImplementation((query: string) => ({
            addEventListener: vi.fn(),
            addListener: vi.fn(),
            dispatchEvent: vi.fn(),
            matches: false,
            media: query,
            onchange: null,
            removeEventListener: vi.fn(),
            removeListener: vi.fn(),
        })),
        writable: true,
    });
});

afterEach(() => {
    cleanup();
});

import { PlaylistRowButton } from '/@/renderer/features/sidebar/components/sidebar-playlist-list';
import styles from '/@/renderer/features/sidebar/components/sidebar-playlist-list.module.css';
import { LibraryItem, Playlist } from '/@/shared/types/domain-types';

const mockCurrentPlaylistContextId = vi.fn(() => 'p-playing');

vi.mock('react-i18next', () => ({
    initReactI18next: { init: vi.fn(), type: '3rdParty' },
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: () => <div data-testid="item-image" />,
    useItemImageUrl: () => undefined,
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByFetch: vi.fn() }),
}));

vi.mock('/@/renderer/hooks/use-drag-drop', () => ({
    useDragDrop: () => ({
        isDraggedOver: false,
        isDragging: false,
        ref: { current: null },
    }),
}));

vi.mock('/@/renderer/hooks/use-drag-monitor', () => ({
    useDragMonitor: () => undefined,
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentPlaylistContextId: () => mockCurrentPlaylistContextId(),
    useCurrentServer: () => ({ id: 's1', type: 'local' }),
    useCurrentServerId: () => 's1',
    usePermissions: () => ({ userId: 'u1' }),
    usePlayButtonBehavior: () => 'now',
    useSidebarPlaylistListFilterRegex: () => '',
    useSidebarPlaylistMode: () => 'compact',
    useSidebarPlaylistSorting: () => false,
}));

const makePlaylist = (id: string, name: string): Playlist =>
    ({
        _itemType: LibraryItem.PLAYLIST,
        _serverId: 's1',
        _serverType: 'local',
        duration: 120,
        id,
        imageId: null,
        imageUrl: null,
        name,
        owner: 'me',
        ownerId: 'u1',
        public: false,
        rules: null,
        songCount: 3,
    }) as unknown as Playlist;

describe('PlaylistRowButton viewed vs playing state', () => {
    it('shows vertical active bar only for the viewed route and playing indicator only for the playing playlist', () => {
        mockCurrentPlaylistContextId.mockReturnValue('p-playing');

        render(
            <MantineProvider>
                <MemoryRouter initialEntries={['/playlists/p-viewed/songs']}>
                    <PlaylistRowButton
                        item={makePlaylist('p-viewed', 'Viewed List')}
                        name="Viewed List"
                        onContextMenu={vi.fn()}
                        to="p-viewed"
                    />
                    <PlaylistRowButton
                        item={makePlaylist('p-playing', 'Playing List')}
                        name="Playing List"
                        onContextMenu={vi.fn()}
                        to="p-playing"
                    />
                </MemoryRouter>
            </MantineProvider>,
        );

        const viewedLink = screen.getByText('Viewed List').closest('a');
        const playingLink = screen.getByText('Playing List').closest('a');

        expect(viewedLink?.className).toContain(styles.rowActive);
        expect(playingLink?.className).not.toContain(styles.rowActive);
        expect(playingLink?.querySelector(`.${styles.playingIndicator}`)).not.toBeNull();
        expect(viewedLink?.querySelector(`.${styles.playingIndicator}`)).toBeNull();
    });

    it('reserves hover control margin only once so playlist titles stay visible in normal mode', () => {
        const css = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/sidebar/components/sidebar-playlist-list.module.css',
            ),
            'utf8',
        );

        expect(css).toContain('&.row-compact > .name-row');
        expect(css).not.toMatch(/\.metadata,\s*\.name-row,/);
    });
});

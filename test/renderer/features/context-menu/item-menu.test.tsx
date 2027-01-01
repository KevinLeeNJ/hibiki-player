// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { ItemMenu } from '/@/renderer/features/context-menu/menus/item-menu';
import { LibraryItem, Playlist, QueueSong, ServerType } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

afterEach(cleanup);
const enqueue = vi.fn();
const similar = [{ id: 'similar' }];
vi.mock('@tanstack/react-query', () => ({
    useQueryClient: () => ({ fetchQuery: async () => similar }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByData: enqueue }),
}));
vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: { similar: () => ({}) },
}));
vi.mock('/@/renderer/api/query-keys', () => ({ queryKeys: { player: { fetch: vi.fn() } } }));
vi.mock('/@/renderer/store', () => ({
    useArtistRadioCount: () => 4,
    useCurrentServer: () => ({ id: 's', type: ServerType.SUBSONIC }),
    useCurrentServerId: () => 's',
    usePermissions: () => ({ playlists: { editPublic: false }, userId: 'me' }),
    usePlayButtonBehavior: () => Play.NOW,
    useShowFavorites: () => true,
    useShowRatings: () => true,
}));
vi.mock('/@/shared/components/context-menu/context-menu', () => {
    const container = ({ children }: PropsWithChildren) => children;
    return {
        ContextMenu: {
            Content: container,
            Divider: () => null,
            Item: ({
                children,
                disabled,
                onSelect,
            }: PropsWithChildren<{ disabled: boolean; onSelect: () => void }>) => (
                <button disabled={disabled} onClick={onSelect}>
                    {children}
                </button>
            ),
            Submenu: container,
            SubmenuContent: container,
            SubmenuTarget: container,
        },
    };
});
vi.mock('/@/renderer/features/context-menu/components/context-menu-preview', () => ({
    ContextMenuPreview: () => null,
}));
vi.mock('/@/renderer/features/context-menu/actions/add-to-playlist-action', () => ({
    AddToPlaylistAction: () => 'AddToPlaylistAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/delete-playlist-action', () => ({
    DeletePlaylistAction: ({ disabled }: { disabled: boolean }) => (
        <button disabled={disabled}>DeletePlaylistAction</button>
    ),
}));
vi.mock('/@/renderer/features/context-menu/actions/download-action', () => ({
    DownloadAction: () => 'DownloadAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/edit-playlist-action', () => ({
    EditPlaylistAction: ({ disabled }: { disabled: boolean }) => (
        <button disabled={disabled}>EditPlaylistAction</button>
    ),
}));
vi.mock('/@/renderer/features/context-menu/actions/get-info-action', () => ({
    GetInfoAction: () => 'GetInfoAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/go-to-action', () => ({
    GoToAction: () => 'GoToAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/move-queue-items-action', () => ({
    MoveQueueItemsAction: () => 'MoveQueueItemsAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/remove-from-playlist-action', () => ({
    RemoveFromPlaylistAction: () => 'RemoveFromPlaylistAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/remove-from-queue-action', () => ({
    RemoveFromQueueAction: () => 'RemoveFromQueueAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/set-favorite-action', () => ({
    SetFavoriteAction: () => 'SetFavoriteAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/set-rating-action', () => ({
    SetRatingAction: () => 'SetRatingAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/share-action', () => ({
    ShareAction: () => 'ShareAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/show-in-file-explorer-action', () => ({
    ShowInFileExplorerAction: () => 'ShowInFileExplorerAction ',
}));
vi.mock('/@/renderer/features/context-menu/actions/shuffle-items-action', () => ({
    ShuffleItemsAction: () => 'ShuffleItemsAction ',
}));

const song = { _serverId: 'local', id: 'song' } as QueueSong;
const onlineBili = { ...song, _serverId: 'online:bili' };
const onlineWy = { ...song, _serverId: 'online:wy', id: 'online:wy:123' };

it('keeps queue controls and info but suppresses library operations on mixed online selections', () => {
    const { container, rerender } = render(
        <ItemMenu items={[song, onlineBili]} type={LibraryItem.QUEUE_SONG} />,
    );
    expect(container.textContent).toContain('RemoveFromQueueAction');
    expect(container.textContent).toContain(
        'MoveQueueItemsAction ShuffleItemsAction GetInfoAction',
    );
    expect(container.textContent).not.toContain('player.trackRadio');
    expect(container.textContent).not.toContain('AddToPlaylistAction');
    rerender(<ItemMenu items={[onlineWy]} type={LibraryItem.PLAYLIST_SONG} />);
    expect(container.textContent).toContain(
        'RemoveFromPlaylistAction AddToPlaylistAction SetFavoriteAction',
    );
    rerender(<ItemMenu items={[onlineBili]} type={LibraryItem.PLAYLIST_SONG} />);
    expect(container.textContent).not.toContain('RemoveFromPlaylistAction');
    expect(container.textContent).not.toContain('AddToPlaylistAction');
});

it('applies public playlist ownership to edit and delete together', () => {
    const item = { id: 'a', ownerId: 'other', public: true } as Playlist;
    const { rerender } = render(<ItemMenu items={[item]} type={LibraryItem.PLAYLIST} />);
    for (const name of ['EditPlaylistAction', 'DeletePlaylistAction'])
        expect(screen.getByText(name).hasAttribute('disabled')).toBe(true);
    rerender(<ItemMenu items={[{ ...item, ownerId: 'me' }]} type={LibraryItem.PLAYLIST} />);
    for (const name of ['EditPlaylistAction', 'DeletePlaylistAction'])
        expect(screen.getByText(name).hasAttribute('disabled')).toBe(false);
});

it('avoids duplicating the queued song for next and last only', async () => {
    const { rerender } = render(<ItemMenu items={[song]} type={LibraryItem.QUEUE_SONG} />);
    for (const [label, mode] of [
        ['player.addNext', Play.NEXT],
        ['player.addLast', Play.LAST],
    ] as const) {
        fireEvent.click(screen.getAllByText(label)[1]);
        await waitFor(() => expect(enqueue).toHaveBeenLastCalledWith(similar, mode));
    }
    fireEvent.click(screen.getByText('player.trackRadio'));
    await waitFor(() => expect(enqueue).toHaveBeenLastCalledWith([song, ...similar], Play.NOW));
    rerender(<ItemMenu items={[song]} type={LibraryItem.SONG} />);
    fireEvent.click(screen.getAllByText('player.addNext')[1]);
    await waitFor(() => expect(enqueue).toHaveBeenLastCalledWith([song, ...similar], Play.NEXT));
});

it.each([
    [LibraryItem.ALBUM, 'albumRadio', 'GoToAction GetInfoAction'],
    [LibraryItem.ALBUM_ARTIST, 'artistRadio', 'GetInfoAction'],
    [LibraryItem.ARTIST, 'artistRadio', 'GetInfoAction'],
    [LibraryItem.FOLDER, null, 'AddToPlaylistAction DownloadAction ShareAction'],
    [LibraryItem.GENRE, null, 'AddToPlaylistAction'],
] as const)('preserves the library actions for %s', (type, radio, tail) => {
    const { container } = render(<ItemMenu items={[]} type={type} />);
    const actions = container.textContent?.trim();
    if (!radio) {
        expect(actions).toEqual(tail);
        return;
    }
    expect(actions).toContain('player.' + radio);
    expect(actions).toContain(
        'AddToPlaylistAction SetFavoriteAction SetRatingAction DownloadAction ShareAction ' + tail,
    );
});

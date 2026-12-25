import { expect, it } from 'vitest';

import {
    buildPlaylistTree,
    canDragOverPlaylistFolder,
    canDropOnPlaylistFolder,
    collectFolderPaths,
    playlistFolderUpdates,
    reorderPlaylistIds,
    visiblePlaylistNodes,
} from '/@/renderer/features/sidebar/utils/playlist-folders';
import { LibraryItem, Playlist } from '/@/shared/types/domain-types';
import { DragOperation, DragTarget } from '/@/shared/types/drag-and-drop';

const playlists = (...names: string[]) => names.map((name) => ({ id: name, name }) as Playlist);
it('keeps folders before leaves, input order, nested counts and single-level labels', () => {
    const items = playlists('z', 'A/first', 'B/y', 'A/C/x', 'a');
    const tree = buildPlaylistTree(items, '/');
    expect(collectFolderPaths(tree)).toEqual(['A', 'A/C', 'B']);
    expect(tree).toMatchObject([
        { leafCount: 2 },
        { leafCount: 1 },
        { displayName: 'z' },
        { displayName: 'a' },
    ]);
    expect(visiblePlaylistNodes(tree, ['A'])).toMatchObject([
        { name: 'C' },
        { displayName: 'first' },
    ]);
    expect(visiblePlaylistNodes(tree, ['A', 'C'])).toMatchObject([{ displayName: 'x' }]);
    expect(visiblePlaylistNodes(tree, ['missing'])).toEqual([]);
    expect(visiblePlaylistNodes(buildPlaylistTree(items, '/', true), ['A'])).toMatchObject([
        { displayName: 'first' },
        { displayName: 'C/x' },
    ]);
    expect(collectFolderPaths(buildPlaylistTree(items, ''))).toEqual([]);
});

it.each([
    ['A/B/C', 'A/B', 'A/B/x'],
    ['A/B/C', 'A', 'A/C/x'],
    ['A/B/C', '', 'C/x'],
    ['A', '', 'x'],
    ['A/B', 'D', 'D/A/B/C/x'],
    ['A', 'A', undefined],
    ['A', 'A/B', undefined],
])('moves %s onto %s without changing unrelated playlists', (from, to, expected) => {
    const items = playlists('A/B/C/x', 'AB/z');
    const source = { id: [from], type: DragTarget.SIDEBAR_PLAYLIST_FOLDER };
    expect(playlistFolderUpdates(source, to, '/', items)).toEqual(
        expected ? [{ newName: expected, playlist: items[0] }] : [],
    );
});

it('distinguishes hover from valid moves and skips unchanged folder assignments', () => {
    const source = {
        id: ['x'],
        itemType: LibraryItem.SONG,
        operation: [DragOperation.ADD],
        type: DragTarget.SONG,
    };
    expect(canDragOverPlaylistFolder(source, 'A', '/')).toBe(true);
    expect(canDropOnPlaylistFolder(source, 'A', '/')).toBe(false);
    const item = playlists('A/x', 'B/y');
    expect(
        playlistFolderUpdates(
            { id: [], item, itemType: LibraryItem.PLAYLIST, type: DragTarget.PLAYLIST },
            'A',
            '/',
            [],
        ),
    ).toEqual([{ newName: 'A/y', playlist: item[1] }]);
});

it('moves selections from both sides of the target as one ordered block', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    expect(reorderPlaylistIds(ids, ['d', 'a'], 'c', 'top')).toEqual(['b', 'd', 'a', 'c', 'e']);
    expect(reorderPlaylistIds(ids, ['d', 'a'], 'c', 'bottom')).toEqual(['b', 'c', 'd', 'a', 'e']);
    expect(reorderPlaylistIds(ids, ['b'], 'missing', 'top')).toBeUndefined();
});

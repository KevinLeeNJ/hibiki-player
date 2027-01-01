// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useRowPlayControl } from '/@/renderer/components/item-list/item-table-list/columns/use-row-play-control';
import { ItemTableListInnerColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ItemTableListStoreProvider } from '/@/renderer/components/item-list/item-table-list/item-table-list-context';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

const addToQueueByData = vi.fn();
const addToQueueByFetch = vi.fn();

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByData, addToQueueByFetch }),
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentPlaylistContextId: () => null,
    usePlayerSong: () => undefined,
    usePlayerStatus: () => PlayerStatus.STOPPED,
}));

describe('useRowPlayControl', () => {
    it('highlights only the active queue entry when a track occurs twice', () => {
        const data = ['first', 'second'].map((_uniqueId) => ({ _uniqueId, id: 'same-song' }));
        const props = { data, itemType: LibraryItem.SONG } as unknown as ItemTableListInnerColumn;
        const { result, unmount } = renderHook(
            () => [
                useRowPlayControl({ ...props, rowIndex: 0 }).isActive,
                useRowPlayControl({ ...props, rowIndex: 1 }).isActive,
            ],
            {
                wrapper: ({ children }) => (
                    <ItemTableListStoreProvider activeRowId="second">
                        {children}
                    </ItemTableListStoreProvider>
                ),
            },
        );
        expect(result.current).toEqual([false, true]);
        unmount();
    });

    it.each([
        LibraryItem.ALBUM,
        LibraryItem.ALBUM_ARTIST,
        LibraryItem.ARTIST,
        LibraryItem.PLAYLIST,
    ])('fetches the current %s row once and ignores rows without IDs', (itemType) => {
        addToQueueByFetch.mockClear();
        const props = {
            data: [{ _serverId: 'other', id: 'stale' }],
            getRowItem: () => ({ _serverId: 'library', id: 'selected' }),
            itemType,
            rowIndex: 0,
        } as unknown as ItemTableListInnerColumn;
        const { rerender, result } = renderHook(useRowPlayControl, { initialProps: props });
        result.current.handlePlay(Play.NEXT);
        rerender({ ...props, getRowItem: () => ({ id: '' }) });
        result.current.handlePlay(Play.NOW);
        expect(addToQueueByFetch).toHaveBeenCalledExactlyOnceWith(
            'library',
            ['selected'],
            itemType,
            Play.NEXT,
        );
        expect(addToQueueByData).not.toHaveBeenCalled();
    });

    it('delegates song row long-press Play.SHUFFLE through controls.onDoubleClick with internalState', () => {
        const song = { _itemType: LibraryItem.SONG, id: 's-2', name: 'Song 2' } as Song;
        const onDoubleClick = vi.fn();
        const internalState = { getData: () => [song] };
        const props = {
            controls: { onDoubleClick },
            data: [null, song],
            enableHeader: true,
            internalState,
            itemType: LibraryItem.SONG,
            rowIndex: 1,
        } as unknown as ItemTableListInnerColumn;

        const { result } = renderHook(() => useRowPlayControl(props));
        result.current.handlePlay(Play.SHUFFLE);

        expect(onDoubleClick).toHaveBeenCalledExactlyOnceWith({
            event: null,
            index: 0,
            internalState,
            item: song,
            itemType: LibraryItem.SONG,
            meta: {
                playType: Play.SHUFFLE,
                singleSongOnly: true,
            },
        });
        expect(addToQueueByData).not.toHaveBeenCalled();
    });
});

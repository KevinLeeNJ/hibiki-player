// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useRowPlayControl } from '/@/renderer/components/item-list/item-table-list/columns/use-row-play-control';
import { ItemTableListInnerColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

const addToQueueByData = vi.fn();

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByData, addToQueueByFetch: vi.fn() }),
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentPlaylistContextId: () => null,
    usePlayerSong: () => undefined,
    usePlayerStatus: () => PlayerStatus.STOPPED,
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-context', () => ({
    useIsActiveRow: () => false,
}));

describe('useRowPlayControl', () => {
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
